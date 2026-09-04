import type { DriveFile, TmdbMovie, TmdbSeries } from "../lib/types";

const TMDB_API = "https://api.themoviedb.org/3";
const IMAGE_BASE = "https://image.tmdb.org/t/p";

interface TmdbSummary {
  id: number;
  title?: string;
  original_title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
}

interface TmdbDetails extends TmdbSummary {
  imdb_id?: string | null;
  external_ids?: { imdb_id?: string | null };
}

interface TmdbFindResponse {
  movie_results?: TmdbSummary[];
  tv_results?: TmdbTvSummary[];
}

interface TmdbSearchResponse {
  results?: TmdbSummary[];
}

interface TmdbTvSummary {
  id: number;
  name?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  first_air_date?: string;
}

interface TmdbTvDetails extends TmdbTvSummary {
  external_ids?: { imdb_id?: string | null };
}

interface TmdbTvSearchResponse {
  results?: TmdbTvSummary[];
}

interface TmdbSeasonEpisode {
  name?: string;
  overview?: string;
  air_date?: string;
  still_path?: string | null;
  season_number?: number;
  episode_number?: number;
}

interface TmdbSeasonResponse {
  episodes?: TmdbSeasonEpisode[];
}

export interface ParsedFileName {
  imdbId: string | null;
  title: string;
  year: number | null;
}

export interface ParsedEpisodeNumber {
  season: number;
  episode: number;
}

export function episodeKey(season: number, episode: number): string {
  return `${season}:${episode}`;
}

export function parseEpisodeFileName(fileName: string): ParsedEpisodeNumber | null {
  const withoutExtension = fileName.replace(/\.[^.]+$/, "");
  const seasonEpisode = withoutExtension.match(
    /(?:^|[\s._-])s(\d{1,2})e(\d{1,4})(?=$|[\s._-])/i,
  );
  if (seasonEpisode?.[1] && seasonEpisode[2]) {
    return { season: Number(seasonEpisode[1]), episode: Number(seasonEpisode[2]) };
  }
  const episodeOnly = withoutExtension.match(
    /(?:^|[\s._-])(?:e|ep(?:isode)?[\s._-]*|tập[\s._-]*)(\d{1,4})(?=$|[\s._-])/iu,
  );
  return episodeOnly?.[1] ? { season: 1, episode: Number(episodeOnly[1]) } : null;
}

export function looksLikeEpisodeFileName(fileName: string): boolean {
  return parseEpisodeFileName(fileName) !== null;
}

export function parseMovieFileName(fileName: string): ParsedFileName {
  const withoutExtension = fileName.replace(/\.[^.]+$/, "");
  const imdbMatch = withoutExtension.match(/\b(tt\d{7,10})\b/i);
  const yearMatch = withoutExtension.match(/(?:^|[\s._\-\[(])(19\d{2}|20\d{2})(?=$|[\s._\-\])])/);
  let titleSource = withoutExtension.replace(/\btt\d{7,10}\b/gi, " ");
  const yearIndex = titleSource.search(/(?:^|[\s._\-\[(])(?:19\d{2}|20\d{2})(?=$|[\s._\-\])])/);
  if (yearIndex >= 0) titleSource = titleSource.slice(0, yearIndex);
  const releaseTagIndex = titleSource.search(
    /(?:^|[\s._\-\[(])(?:2160p|1080p|720p|480p|uhd|bluray|blu-ray|brrip|web-dl|webdl|webrip|hdtv|remux|x264|x265|h264|h265|hevc|av1|hdr10?|dolby[ ._-]?vision|dv|aac|ac3|dts)(?=$|[\s._\-\])])/i,
  );
  if (releaseTagIndex >= 0) titleSource = titleSource.slice(0, releaseTagIndex);

  const title = titleSource
    .replace(/\[[^\]]*]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/^[\s._-]+|[\s._-]+$/g, "")
    .replace(/[._]+/g, " ")
    .replace(/\s+-\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    imdbId: imdbMatch?.[1]?.toLowerCase() ?? null,
    title,
    year: yearMatch?.[1] ? Number(yearMatch[1]) : null,
  };
}

async function tmdbGet<T>(path: string, apiKey: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams({ api_key: apiKey, language: "vi-VN", ...params });
  const response = await fetch(`${TMDB_API}${path}?${query.toString()}`);
  if (!response.ok) throw new Error(`TMDB request failed (${response.status}) for ${path}`);
  return response.json<T>();
}

function toMovie(details: TmdbDetails, fallbackImdbId: string | null): TmdbMovie | null {
  const imdbId = details.imdb_id ?? details.external_ids?.imdb_id ?? fallbackImdbId;
  if (!imdbId || !/^tt\d{7,10}$/i.test(imdbId)) return null;
  const releaseYear = details.release_date?.slice(0, 4);
  return {
    imdbId: imdbId.toLowerCase(),
    title: details.title ?? details.original_title ?? imdbId,
    year: releaseYear && /^\d{4}$/.test(releaseYear) ? Number(releaseYear) : null,
    poster: details.poster_path ? `${IMAGE_BASE}/w500${details.poster_path}` : null,
    background: details.backdrop_path ? `${IMAGE_BASE}/w1280${details.backdrop_path}` : null,
    overview: details.overview ?? "",
  };
}

export async function resolveMovie(file: DriveFile, apiKey: string): Promise<TmdbMovie | null> {
  if (looksLikeEpisodeFileName(file.name)) return null;
  const parsed = parseMovieFileName(file.name);
  let summary: TmdbSummary | undefined;

  if (parsed.imdbId) {
    const found = await tmdbGet<TmdbFindResponse>(
      `/find/${encodeURIComponent(parsed.imdbId)}`,
      apiKey,
      { external_source: "imdb_id" },
    );
    summary = found.movie_results?.[0];
  } else if (parsed.title) {
    const searchParams: Record<string, string> = { query: parsed.title, include_adult: "false" };
    if (parsed.year) searchParams.year = String(parsed.year);
    const found = await tmdbGet<TmdbSearchResponse>("/search/movie", apiKey, searchParams);
    summary = found.results?.[0];
  }

  if (!summary) return null;
  const details = await tmdbGet<TmdbDetails>(`/movie/${summary.id}`, apiKey, {
    append_to_response: "external_ids",
  });
  return toMovie(details, parsed.imdbId);
}

export async function resolveSeries(
  folderName: string,
  seasons: number[],
  apiKey: string,
): Promise<TmdbSeries | null> {
  const parsed = parseMovieFileName(folderName);
  let summary: TmdbTvSummary | undefined;

  if (parsed.imdbId) {
    const found = await tmdbGet<TmdbFindResponse>(
      `/find/${encodeURIComponent(parsed.imdbId)}`,
      apiKey,
      { external_source: "imdb_id" },
    );
    summary = found.tv_results?.[0];
  } else if (parsed.title) {
    const searchParams: Record<string, string> = { query: parsed.title, include_adult: "false" };
    if (parsed.year) searchParams.first_air_date_year = String(parsed.year);
    const found = await tmdbGet<TmdbTvSearchResponse>("/search/tv", apiKey, searchParams);
    summary = found.results?.[0];
  }
  if (!summary) return null;

  const details = await tmdbGet<TmdbTvDetails>(`/tv/${summary.id}`, apiKey, {
    append_to_response: "external_ids",
  });
  const imdbId = details.external_ids?.imdb_id ?? parsed.imdbId;
  if (!imdbId || !/^tt\d{7,10}$/i.test(imdbId)) return null;

  const episodes: TmdbSeries["episodes"] = {};
  for (const seasonNumber of [...new Set(seasons)].sort((a, b) => a - b)) {
    const season = await tmdbGet<TmdbSeasonResponse>(
      `/tv/${summary.id}/season/${seasonNumber}`,
      apiKey,
    );
    for (const item of season.episodes ?? []) {
      const episodeNumber = item.episode_number;
      if (!episodeNumber) continue;
      const itemSeason = item.season_number ?? seasonNumber;
      episodes[episodeKey(itemSeason, episodeNumber)] = {
        title: item.name?.trim() || `Tập ${episodeNumber}`,
        season: itemSeason,
        episode: episodeNumber,
        released: item.air_date || undefined,
        overview: item.overview?.trim() || undefined,
        thumbnail: item.still_path ? `${IMAGE_BASE}/w500${item.still_path}` : undefined,
      };
    }
  }

  const releaseYear = details.first_air_date?.slice(0, 4);
  return {
    imdbId: imdbId.toLowerCase(),
    title: details.name ?? details.original_name ?? parsed.title ?? imdbId,
    year: releaseYear && /^\d{4}$/.test(releaseYear) ? Number(releaseYear) : parsed.year,
    poster: details.poster_path ? `${IMAGE_BASE}/w500${details.poster_path}` : null,
    background: details.backdrop_path ? `${IMAGE_BASE}/w1280${details.backdrop_path}` : null,
    overview: details.overview ?? "",
    episodes,
  };
}
