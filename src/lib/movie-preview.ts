export interface MovieExtras {
  description?: string;
  runtime?: string;
  genres?: string[];
  imdbRating?: string;
}

export async function cinemetaExtras(id: string): Promise<MovieExtras> {
  const response = await fetch(`https://v3-cinemeta.strem.io/meta/movie/${id}.json`, {
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(`Cinemeta HTTP ${response.status}`);
  const { meta } = await response.json() as { meta?: Record<string, unknown> };
  if (!meta || meta.id !== id) return {};
  const rating = Number(meta.imdbRating);
  return {
    ...(rating >= 1 && rating <= 10 ? { imdbRating: String(rating) } : {}),
    ...(typeof meta.description === "string" && meta.description ? { description: meta.description } : {}),
    ...(typeof meta.runtime === "string" && meta.runtime ? { runtime: meta.runtime } : {}),
    ...(Array.isArray(meta.genres) ? { genres: meta.genres.filter((g): g is string => typeof g === "string") } : {}),
  };
}
