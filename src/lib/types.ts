import type { MovieExtras } from "./movie-preview";
export type Bindings = Env & { VIEWERS: DurableObjectNamespace };
export type SecretBindings = Pick<
  Env,
  | "TMDB_API_KEY"
  | "GDRIVE_SA_CLIENT_EMAIL"
  | "GDRIVE_SA_PRIVATE_KEY"
  | "GDRIVE_FOLDER_ID"
  | "REINDEX_SECRET"
>;

export interface MovieRecord extends MovieExtras {
  imdbId: string;
  driveFileId: string;
  title: string;
  year: number | null;
  poster: string | null;
  background: string | null;
  overview: string;
  fileSize: number | null;
  mimeType: string;
  modifiedTime: string;
}

export interface CatalogEntry extends MovieExtras {
  imdbId: string;
  title: string;
  poster: string | null;
  year: number | null;
}

export interface SeriesVideo {
  id: string;
  title: string;
  season: number;
  episode: number;
  released?: string;
  overview?: string;
  thumbnail?: string;
}

export interface SeriesMetaRecord {
  imdbId: string;
  title: string;
  year: number | null;
  poster: string | null;
  background: string | null;
  overview: string;
  videos: SeriesVideo[];
}

export interface SeriesEpisodeFile {
  driveFileId: string;
  title: string;
  season: number;
  episode: number;
  fileSize: number | null;
  mimeType: string;
  modifiedTime: string;
}

export interface SeriesFilesRecord {
  imdbId: string;
  episodes: Record<string, SeriesEpisodeFile>;
}

export interface AccessTokenRecord {
  accessToken: string;
  expiresAt: number;
  obtainedAt: number;
}

export interface DriveIndexEntry {
  unmatchedReason?: string;
  modifiedTime: string;
  imdbId: string | null;
  parserVersion?: number;
  fileName?: string;
  mediaType?: "movie" | "series";
  seriesFolderId?: string;
  season?: number;
  episode?: number;
}

export type DriveIndex = Record<string, DriveIndexEntry>;

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime: string;
  folderPath: DriveFolderRef[];
}

export interface DriveFolderRef {
  id: string;
  name: string;
}

export interface TmdbMovie extends MovieExtras {
  imdbId: string;
  title: string;
  year: number | null;
  poster: string | null;
  background: string | null;
  overview: string;
}

export interface TmdbEpisode {
  title: string;
  season: number;
  episode: number;
  released?: string;
  overview?: string;
  thumbnail?: string;
}

export interface TmdbSeries {
  imdbId: string;
  title: string;
  year: number | null;
  poster: string | null;
  background: string | null;
  overview: string;
  episodes: Record<string, TmdbEpisode>;
}

export interface ReindexResult {
  scanned: number;
  changed: number;
  processed: number;
  indexed: number;
  removed: number;
  unmatched: number;
  failed: number;
  remaining: number;
  complete: boolean;
  moviesIndexed: number;
  seriesIndexed: number;
  episodesIndexed: number;
  rootsConfigured: number;
  rootsScanned: number;
  rootsFailed: number;
  catalogMoviesTotal: number;
  catalogSeriesTotal: number;
  matchedFilesTotal: number;
  unmatchedFilesTotal: number;
  unprocessedFilesTotal: number;
}
