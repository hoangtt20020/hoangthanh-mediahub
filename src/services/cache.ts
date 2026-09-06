import type {
  AccessTokenRecord,
  CatalogEntry,
  DriveIndex,
  MovieRecord,
  SeriesFilesRecord,
  SeriesMetaRecord,
} from "../lib/types";

const MOVIE_PREFIX = "movie:";
const CATALOG_KEY = "catalog:index";
const SERIES_CATALOG_KEY = "catalog:series:index";
const DRIVE_INDEX_KEY = "drive:index";
const TOKEN_KEY = "gdrive:access_token";
const DRIVE_ROOTS_KEY = "config:gdrive_roots";
const SERIES_META_PREFIX = "series:";
const SERIES_FILES_SUFFIX = ":files";

export const movieKey = (imdbId: string): string => `${MOVIE_PREFIX}${imdbId}`;
export const seriesMetaKey = (imdbId: string): string => `${SERIES_META_PREFIX}${imdbId}:meta`;
export const seriesFilesKey = (imdbId: string): string => `${SERIES_META_PREFIX}${imdbId}${SERIES_FILES_SUFFIX}`;

export async function getMovie(kv: KVNamespace, imdbId: string): Promise<MovieRecord | null> {
  return kv.get<MovieRecord>(movieKey(imdbId), "json");
}

export async function putMovie(kv: KVNamespace, movie: MovieRecord): Promise<void> {
  await kv.put(movieKey(movie.imdbId), JSON.stringify(movie));
}

export async function deleteMovie(kv: KVNamespace, imdbId: string): Promise<void> {
  await kv.delete(movieKey(imdbId));
}

export async function getSeriesMeta(kv: KVNamespace, imdbId: string): Promise<SeriesMetaRecord | null> {
  return kv.get<SeriesMetaRecord>(seriesMetaKey(imdbId), "json");
}

export async function putSeriesMeta(kv: KVNamespace, series: SeriesMetaRecord): Promise<void> {
  await kv.put(seriesMetaKey(series.imdbId), JSON.stringify(series));
}

export async function deleteSeries(kv: KVNamespace, imdbId: string): Promise<void> {
  await Promise.all([kv.delete(seriesMetaKey(imdbId)), kv.delete(seriesFilesKey(imdbId))]);
}

export async function getSeriesFiles(kv: KVNamespace, imdbId: string): Promise<SeriesFilesRecord | null> {
  return kv.get<SeriesFilesRecord>(seriesFilesKey(imdbId), "json");
}

export async function putSeriesFiles(kv: KVNamespace, files: SeriesFilesRecord): Promise<void> {
  await kv.put(seriesFilesKey(files.imdbId), JSON.stringify(files));
}

export async function getCatalog(kv: KVNamespace): Promise<CatalogEntry[]> {
  return (await kv.get<CatalogEntry[]>(CATALOG_KEY, "json")) ?? [];
}

export async function putCatalog(kv: KVNamespace, catalog: CatalogEntry[]): Promise<void> {
  await kv.put(CATALOG_KEY, JSON.stringify(catalog));
}

export async function getSeriesCatalog(kv: KVNamespace): Promise<CatalogEntry[]> {
  return (await kv.get<CatalogEntry[]>(SERIES_CATALOG_KEY, "json")) ?? [];
}

export async function putSeriesCatalog(kv: KVNamespace, catalog: CatalogEntry[]): Promise<void> {
  await kv.put(SERIES_CATALOG_KEY, JSON.stringify(catalog));
}

export async function getDriveIndex(kv: KVNamespace): Promise<DriveIndex> {
  return (await kv.get<DriveIndex>(DRIVE_INDEX_KEY, "json")) ?? {};
}

export async function putDriveIndex(kv: KVNamespace, index: DriveIndex): Promise<void> {
  await kv.put(DRIVE_INDEX_KEY, JSON.stringify(index));
}

export async function getAccessToken(kv: KVNamespace): Promise<AccessTokenRecord | null> {
  return kv.get<AccessTokenRecord>(TOKEN_KEY, "json");
}

export async function putAccessToken(kv: KVNamespace, token: AccessTokenRecord): Promise<void> {
  await kv.put(TOKEN_KEY, JSON.stringify(token));
}

export async function getDriveRoots(kv: KVNamespace): Promise<string[] | null> {
  const record = await kv.get<{ folderIds?: unknown }>(DRIVE_ROOTS_KEY, "json");
  if (!record || !Array.isArray(record.folderIds)) return null;
  return record.folderIds.filter((value): value is string => typeof value === "string");
}

export async function putDriveRoots(kv: KVNamespace, folderIds: string[]): Promise<void> {
  await kv.put(DRIVE_ROOTS_KEY, JSON.stringify({ folderIds, updatedAt: new Date().toISOString() }));
}
