import snapshot from "./legacy-previews.json";
import type { MovieExtras } from "./movie-preview";

const existing: Record<string, MovieExtras & {
  ratedPoster?: string; posterSource?: string; posterRating?: string;
}> = snapshot;

export function catalogPoster(origin: string, id: string, source: string | null, rating?: string) {
  const item = existing[id];
  if (item?.ratedPoster && source === item.posterSource && rating === item.posterRating)
    return origin + item.ratedPoster;
  return source ?? undefined;
}

export function previewFields(id: string, entry: MovieExtras): MovieExtras {
  const old = existing[id];
  return {
    description: entry.description || old?.description,
    runtime: entry.runtime || old?.runtime,
    genres: entry.genres ?? old?.genres,
    imdbRating: entry.imdbRating ?? old?.imdbRating,
  };
}
