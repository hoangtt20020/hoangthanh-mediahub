export type MediaType = "movie" | "series";
export type ApiType = "movie" | "tv";

export interface ApiMedia {
  id: string | number;
  type?: string;
  title?: string;
  name?: string;
  poster?: string;
  image?: string;
  backdrop?: string;
  overview?: string;
  year?: string | number;
  rating?: string | number;
  runtime?: number;
  release_date?: string;
  genres?: string[];
  cast?: { name?: string }[];
  seasons?: { number?: number; season_number?: number; episode_count?: number; episodeCount?: number }[];
}

export interface ApiEnvelope {
  success: boolean;
  error?: string;
}
export interface ApiList extends ApiEnvelope {
  results: ApiMedia[];
  page?: number;
  totalPages?: number;
}
export interface ApiDetails extends ApiMedia, ApiEnvelope {}
export interface ApiEpisode {
  number?: number;
  episode_number?: number;
  name?: string;
  overview?: string;
  still?: string;
  still_path?: string;
  air_date?: string;
}
export interface ApiSeason extends ApiEnvelope { episodes: ApiEpisode[] }
export interface ApiSource {
  url: string;
  quality?: string;
  type?: string;
  server?: string;
  headers?: Record<string, string>;
  skipProxy?: boolean;
}
export interface ApiSubtitle { url: string; lang?: string; language?: string; label?: string }
export interface ApiStreams extends ApiEnvelope {
  provider?: string;
  sources: ApiSource[];
  subtitles?: ApiSubtitle[];
  headers?: Record<string, string>;
}
export interface Subtitle { id: string; url: string; lang: string }
export interface Video {
  id: string;
  title: string;
  season: number;
  episode: number;
  released?: string;
  overview?: string;
  thumbnail?: string;
}
export interface Meta {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  background?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  runtime?: string;
  genres?: string[];
  cast?: string[];
  videos?: Video[];
}
export interface Stream {
  name: string;
  title: string;
  description: string;
  url: string;
  subtitles: Subtitle[];
  behaviorHints: {
    notWebReady: boolean;
    bingeGroup: string;
    proxyHeaders?: { request: Record<string, string> };
  };
}
