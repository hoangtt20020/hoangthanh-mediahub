import { errorMessage, log } from "../lib/log";
import type {
  Bindings,
  CatalogEntry,
  DriveFile,
  DriveIndex,
  DriveIndexEntry,
  ReindexResult,
  SeriesMetaRecord,
} from "../lib/types";
import {
  deleteMovie,
  deleteSeries,
  getAccessToken,
  getCatalog,
  getDriveIndex,
  getDriveRoots,
  getSeriesCatalog,
  putCatalog,
  putDriveIndex,
  putMovie,
  putSeriesCatalog,
  putSeriesFiles,
  putSeriesMeta,
} from "./cache";
import { configuredDriveFolderIds, listDriveVideosFromRoots } from "./gdrive";
import { cinemetaExtras, type MovieExtras } from "../lib/movie-preview";
import {
  episodeKey,
  movieRequestBudget,
  parseEpisodeFileName,
  parseMovieFileName,
  resolveMovie,
  resolveSeries,
} from "./tmdb";

const MAX_TASKS_PER_RUN = 20;
const MAX_FREE_PLAN_SUBREQUESTS = 50;
const SUBREQUEST_HEADROOM = 5;
const PARSER_VERSION = 3;

export class ReindexError extends Error {
  constructor(message: string, readonly status = 500) {
    super(message);
  }
}

interface SeriesGroup {
  folderId: string;
  folderName: string;
  files: DriveFile[];
}

type ReindexTask =
  | { kind: "movie"; file: DriveFile; cost: number }
  | { kind: "series"; group: SeriesGroup; cost: number }
  | { kind: "orphan"; file: DriveFile; cost: number };

function seriesFolderFor(file: DriveFile): { id: string; name: string } | null {
  const path = [...file.folderPath].reverse();
  const withImdb = path.find((folder) => Boolean(parseMovieFileName(folder.name).imdbId));
  if (withImdb) return withImdb;
  const candidate = path.find((folder) => !/^season[ ._-]*\d+$/i.test(folder.name) && !/^(series|shows?|tv)$/i.test(folder.name));
  return candidate ?? null;
}

function changedFile(file: DriveFile, previous: DriveIndexEntry | undefined, expectedType?: "movie" | "series"): boolean {
  return !previous || previous.parserVersion !== PARSER_VERSION || previous.modifiedTime !== file.modifiedTime ||
    previous.fileName !== file.name || (expectedType ? previous.mediaType !== expectedType : false);
}

function changedSeriesGroup(group: SeriesGroup, driveIndex: DriveIndex): boolean {
  const currentIds = new Set(group.files.map((file) => file.id));
  if (group.files.some((file) => {
    const previous = driveIndex[file.id];
    return !previous || previous.parserVersion !== PARSER_VERSION || previous.modifiedTime !== file.modifiedTime ||
      previous.fileName !== file.name || previous.mediaType === "movie" || previous.seriesFolderId !== group.folderId;
  })) return true;
  return Object.entries(driveIndex).some(
    ([fileId, entry]) => entry.seriesFolderId === group.folderId && !currentIds.has(fileId),
  );
}

function preview(imdbId: string, title: string, poster: string | null, year: number | null): CatalogEntry {
  return { imdbId, title, poster, year };
}

function writeSeriesIndexEntry(
  driveIndex: DriveIndex,
  file: DriveFile,
  seriesId: string | null,
  seriesFolderId: string,
  season?: number,
  episode?: number,
): void {
  driveIndex[file.id] = {
    modifiedTime: file.modifiedTime,
    imdbId: seriesId,
    parserVersion: PARSER_VERSION,
    fileName: file.name,
    mediaType: seriesId ? "series" : undefined,
    seriesFolderId,
    season,
    episode,
  };
}

export async function reindexDrive(env: Bindings): Promise<ReindexResult> {
  const token = await getAccessToken(env.MEDIAHUB_KV);
  if (!token) throw new ReindexError("Google access token is not available; wait for the refresh cron", 503);

  const savedFolderIds = await getDriveRoots(env.MEDIAHUB_KV);
  const folderIds = savedFolderIds ?? configuredDriveFolderIds(env.GDRIVE_FOLDER_ID, env.GDRIVE_FOLDER_IDS);
  const [{ files, requestCount, failedRoots }, driveIndex, oldCatalog, oldSeriesCatalog] = await Promise.all([
    listDriveVideosFromRoots(folderIds, token.accessToken),
    getDriveIndex(env.MEDIAHUB_KV),
    getCatalog(env.MEDIAHUB_KV),
    getSeriesCatalog(env.MEDIAHUB_KV),
  ]);
  const currentIds = new Set(files.map((file) => file.id));
  const catalogById = new Map(oldCatalog.map((entry) => [entry.imdbId, entry]));
  const seriesCatalogById = new Map(oldSeriesCatalog.map((entry) => [entry.imdbId, entry]));
  const oldSeriesIds = new Set(
    Object.values(driveIndex).filter((entry) => entry.mediaType === "series" && entry.imdbId).map((entry) => entry.imdbId!),
  );
  let catalogChanged = false;
  let seriesCatalogChanged = false;
  let indexChanged = false;
  let removed = 0;
  const changedSeriesFolders = new Set<string>();

  if (failedRoots.length === 0) {
    for (const [fileId, previous] of Object.entries(driveIndex)) {
      if (currentIds.has(fileId)) continue;
      delete driveIndex[fileId];
      indexChanged = true;
      if (previous.seriesFolderId) changedSeriesFolders.add(previous.seriesFolderId);
      if (previous.mediaType === "movie" && previous.imdbId) {
        const replacement = Object.entries(driveIndex).find(
          ([candidateId, entry]) => candidateId !== fileId && currentIds.has(candidateId) &&
            entry.mediaType === "movie" && entry.imdbId === previous.imdbId,
        );
        if (replacement) {
          replacement[1].parserVersion = 0;
          indexChanged = true;
        } else {
          await deleteMovie(env.MEDIAHUB_KV, previous.imdbId);
          if (catalogById.delete(previous.imdbId)) catalogChanged = true;
        }
        removed += 1;
      }
      if (previous.mediaType === "series" && previous.imdbId) {
        const replacement = Object.entries(driveIndex).find(
          ([candidateId, entry]) => candidateId !== fileId && currentIds.has(candidateId) &&
            entry.mediaType === "series" && entry.imdbId === previous.imdbId && entry.seriesFolderId,
        );
        if (replacement?.[1].seriesFolderId) changedSeriesFolders.add(replacement[1].seriesFolderId);
      }
    }
  }

  const groups = new Map<string, SeriesGroup>();
  const movieFiles: DriveFile[] = [];
  const orphanEpisodes: DriveFile[] = [];
  for (const file of files) {
    const episode = parseEpisodeFileName(file.name);
    if (!episode) {
      movieFiles.push(file);
      continue;
    }
    const folder = seriesFolderFor(file);
    if (!folder) {
      orphanEpisodes.push(file);
      continue;
    }
    const group = groups.get(folder.id) ?? { folderId: folder.id, folderName: folder.name, files: [] };
    group.files.push(file);
    groups.set(folder.id, group);
  }

  const tasks: ReindexTask[] = [];
  for (const group of groups.values()) {
    if (changedSeriesFolders.has(group.folderId) || changedSeriesGroup(group, driveIndex)) {
      const seasons = group.files.map((file) => parseEpisodeFileName(file.name)?.season ?? 1);
      tasks.push({ kind: "series", group, cost: 2 + new Set(seasons).size });
    }
  }
  for (const file of movieFiles) {
    if (changedFile(file, driveIndex[file.id], "movie")) {
      tasks.push({ kind: "movie", file, cost: movieRequestBudget(file.name) + 1 });
    }
  }
  for (const file of orphanEpisodes) {
    if (changedFile(file, driveIndex[file.id])) tasks.push({ kind: "orphan", file, cost: 0 });
  }

  const availableSubrequests = Math.max(0, MAX_FREE_PLAN_SUBREQUESTS - SUBREQUEST_HEADROOM - requestCount);
  let remainingSubrequests = availableSubrequests;
  let processed = 0;
  let indexed = 0;
  let moviesIndexed = 0;
  let seriesIndexed = 0;
  let episodesIndexed = 0;
  let unmatched = 0;
  let failed = failedRoots.length;

  for (const task of tasks) {
    if (processed >= MAX_TASKS_PER_RUN || task.cost > remainingSubrequests) break;
    processed += 1;
    remainingSubrequests -= task.cost;
    try {
      if (task.kind === "orphan") {
        writeSeriesIndexEntry(driveIndex, task.file, null, "");
        indexChanged = true;
        unmatched += 1;
        continue;
      }

      if (task.kind === "movie") {
        const previous = driveIndex[task.file.id];
        const match = await resolveMovie(task.file, env.TMDB_API_KEY);
        if ("reason" in match) {
          if (previous?.mediaType === "movie" && previous.imdbId) {
            await deleteMovie(env.MEDIAHUB_KV, previous.imdbId);
            if (catalogById.delete(previous.imdbId)) catalogChanged = true;
          }
          driveIndex[task.file.id] = {
            modifiedTime: task.file.modifiedTime,
            imdbId: null,
            parserVersion: PARSER_VERSION,
            fileName: task.file.name,
            unmatchedReason: match.reason,
            mediaType: "movie",
          };
          indexChanged = true;
          unmatched += 1;
          continue;
        }
        const tmdb = match.movie;
        let enrichment: MovieExtras = {};
        try {
          enrichment = await cinemetaExtras(tmdb.imdbId);
        } catch (error) {
          log("warn", "movie_rating_unavailable", { imdbId: tmdb.imdbId, error: String(error) });
        }
        const extras = {
          description: tmdb.overview || enrichment.description,
          genres: tmdb.genres ?? enrichment.genres,
          runtime: tmdb.runtime || enrichment.runtime,
          imdbRating: enrichment.imdbRating ?? catalogById.get(tmdb.imdbId)?.imdbRating,
        };
        const movie = {
          ...tmdb,
          ...extras,
          driveFileId: task.file.id,
          fileSize: task.file.size ? Number(task.file.size) : null,
          mimeType: task.file.mimeType,
          modifiedTime: task.file.modifiedTime,
        };
        if (previous?.mediaType === "movie" && previous.imdbId && previous.imdbId !== movie.imdbId) {
          await deleteMovie(env.MEDIAHUB_KV, previous.imdbId);
          if (catalogById.delete(previous.imdbId)) catalogChanged = true;
          log("info", "reindex_movie_id_changed", {
            fileId: task.file.id,
            oldImdbId: previous.imdbId,
            newImdbId: movie.imdbId,
          });
        }
        await putMovie(env.MEDIAHUB_KV, movie);
        catalogById.set(movie.imdbId, { ...preview(movie.imdbId, movie.title, movie.poster, movie.year), ...extras });
        catalogChanged = true;
        driveIndex[task.file.id] = {
          modifiedTime: task.file.modifiedTime,
          imdbId: movie.imdbId,
          parserVersion: PARSER_VERSION,
          fileName: task.file.name,
          mediaType: "movie",
        };
        indexChanged = true;
        indexed += 1;
        moviesIndexed += 1;
        log("info", "reindex_movie_indexed", { imdbId: movie.imdbId });
        continue;
      }

      const group = task.group;
      const seasons = group.files.map((file) => parseEpisodeFileName(file.name)?.season ?? 1);
      const tmdb = await resolveSeries(group.folderName, seasons, env.TMDB_API_KEY);
      if (!tmdb) {
        for (const file of group.files) writeSeriesIndexEntry(driveIndex, file, null, group.folderId);
        indexChanged = true;
        unmatched += group.files.length;
        log("warn", "reindex_series_unmatched", { folderName: group.folderName, files: group.files.length });
        continue;
      }

      const previousSeriesIds = new Set(
        Object.values(driveIndex).filter((entry) => entry.seriesFolderId === group.folderId && entry.imdbId).map((entry) => entry.imdbId!),
      );
      const episodes: Record<string, { driveFileId: string; title: string; season: number; episode: number; fileSize: number | null; mimeType: string; modifiedTime: string }> = {};
      const videos: SeriesMetaRecord["videos"] = [];
      const seen = new Set<string>();
      for (const file of [...group.files].sort((a, b) => a.name.localeCompare(b.name))) {
        const parsed = parseEpisodeFileName(file.name);
        if (!parsed) continue;
        const key = episodeKey(parsed.season, parsed.episode);
        if (seen.has(key)) {
          log("warn", "reindex_duplicate_episode", { seriesId: tmdb.imdbId, key });
          continue;
        }
        seen.add(key);
        const metadata = tmdb.episodes[key];
        const title = metadata?.title ?? `Tập ${parsed.episode}`;
        videos.push({
          id: `${tmdb.imdbId}:${parsed.season}:${parsed.episode}`,
          title,
          season: parsed.season,
          episode: parsed.episode,
          released: metadata?.released,
          overview: metadata?.overview,
          thumbnail: metadata?.thumbnail,
        });
        episodes[key] = {
          driveFileId: file.id,
          title,
          season: parsed.season,
          episode: parsed.episode,
          fileSize: file.size ? Number(file.size) : null,
          mimeType: file.mimeType,
          modifiedTime: file.modifiedTime,
        };
        writeSeriesIndexEntry(driveIndex, file, tmdb.imdbId, group.folderId, parsed.season, parsed.episode);
      }
      const series: SeriesMetaRecord = {
        imdbId: tmdb.imdbId,
        title: tmdb.title,
        year: tmdb.year,
        poster: tmdb.poster,
        background: tmdb.background,
        overview: tmdb.overview,
        videos: videos.sort((a, b) => a.season - b.season || a.episode - b.episode),
      };
      await putSeriesMeta(env.MEDIAHUB_KV, series);
      await putSeriesFiles(env.MEDIAHUB_KV, { imdbId: tmdb.imdbId, episodes });
      for (const oldId of previousSeriesIds) {
        if (oldId === tmdb.imdbId) continue;
        await deleteSeries(env.MEDIAHUB_KV, oldId);
        if (seriesCatalogById.delete(oldId)) seriesCatalogChanged = true;
      }
      seriesCatalogById.set(tmdb.imdbId, preview(tmdb.imdbId, tmdb.title, tmdb.poster, tmdb.year));
      seriesCatalogChanged = true;
      indexChanged = true;
      indexed += 1;
      seriesIndexed += 1;
      episodesIndexed += Object.keys(episodes).length;
      log("info", "reindex_series_indexed", { seriesId: tmdb.imdbId, episodes: Object.keys(episodes).length });
    } catch (error) {
      failed += 1;
      log("error", "reindex_task_failed", { kind: task.kind, error: errorMessage(error) });
    }
  }

  const activeSeriesIds = new Set(
    Object.entries(driveIndex).filter(([fileId, entry]) => currentIds.has(fileId) && entry.mediaType === "series" && entry.imdbId).map(([, entry]) => entry.imdbId!),
  );
  if (failedRoots.length === 0 && failed === 0 && processed === tasks.length) {
    const activeMovieIds = new Set(
      Object.entries(driveIndex)
        .filter(([fileId, entry]) => currentIds.has(fileId) && entry.mediaType === "movie" && entry.imdbId)
        .map(([, entry]) => entry.imdbId!),
    );
    for (const [imdbId] of catalogById) {
      if (activeMovieIds.has(imdbId)) continue;
      catalogById.delete(imdbId);
      await deleteMovie(env.MEDIAHUB_KV, imdbId);
      catalogChanged = true;
      log("info", "reindex_orphan_movie_removed", { imdbId });
    }
  }
  if (failedRoots.length === 0) {
    for (const oldId of oldSeriesIds) {
      if (activeSeriesIds.has(oldId)) continue;
      await deleteSeries(env.MEDIAHUB_KV, oldId);
      if (seriesCatalogById.delete(oldId)) seriesCatalogChanged = true;
      removed += 1;
    }
  }

  if (indexChanged) await putDriveIndex(env.MEDIAHUB_KV, driveIndex);
  if (catalogChanged || oldCatalog.length === 0) await putCatalog(env.MEDIAHUB_KV, [...catalogById.values()].sort((a, b) => a.title.localeCompare(b.title)));
  if (seriesCatalogChanged || oldSeriesCatalog.length === 0) await putSeriesCatalog(env.MEDIAHUB_KV, [...seriesCatalogById.values()].sort((a, b) => a.title.localeCompare(b.title)));

  const remaining = tasks.length - processed + failed;
  // Totals describe the current scan, not just files handled in this run.
  // Multiple files sharing an IMDb ID count separately here but once in catalog.
  let matchedFilesTotal = 0;
  let unmatchedFilesTotal = 0;
  let unprocessedFilesTotal = 0;
  for (const file of files) {
    const entry = driveIndex[file.id];
    if (!entry || entry.modifiedTime !== file.modifiedTime || entry.fileName !== file.name ||
      entry.parserVersion !== PARSER_VERSION) {
      unprocessedFilesTotal += 1;
    } else if (entry.imdbId === null) {
      unmatchedFilesTotal += 1;
    } else {
      matchedFilesTotal += 1;
    }
  }
  const result: ReindexResult = {
    scanned: files.length,
    changed: tasks.length,
    processed,
    indexed,
    removed,
    unmatched,
    failed,
    remaining,
    complete: remaining === 0,
    moviesIndexed,
    seriesIndexed,
    episodesIndexed,
    rootsConfigured: folderIds.length,
    rootsScanned: folderIds.length - failedRoots.length,
    rootsFailed: failedRoots.length,
    catalogMoviesTotal: catalogById.size,
    catalogSeriesTotal: seriesCatalogById.size,
    matchedFilesTotal,
    unmatchedFilesTotal,
    unprocessedFilesTotal,
  };
  log("info", "reindex_complete", { ...result });
  return result;
}
