import snapshot from "./legacy-previews.json";
import type { MovieExtras } from "./movie-preview";

const existing: Record<string, MovieExtras> = snapshot;

export function previewFields(id: string, entry: MovieExtras): MovieExtras {
  const old = existing[id];
  return {
    description: entry.description || old?.description,
    runtime: entry.runtime || old?.runtime,
    genres: entry.genres ?? old?.genres,
    imdbRating: entry.imdbRating ?? old?.imdbRating,
  };
}
