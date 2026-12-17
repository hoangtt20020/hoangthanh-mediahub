import type { Context } from "hono";
import { previewFields } from "../lib/catalog-preview";
import type { Bindings } from "../lib/types";
import { getMovie, getSeriesMeta } from "../services/cache";

function cleanImdbId(value: string | undefined): string {
  return (value ?? "").replace(/\.json$/i, "").toLowerCase();
}

export async function movieMeta(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  const imdbId = cleanImdbId(c.req.param("imdbId"));
  if (!/^tt\d{7,10}$/.test(imdbId)) return c.json({ meta: null }, 404);
  const movie = await getMovie(c.env.MEDIAHUB_KV, imdbId);
  if (!movie) return c.json({ meta: null }, 404);
  return c.json({
    meta: {
      id: movie.imdbId,
      type: "movie",
      name: movie.title,
      poster: movie.poster ?? undefined,
      background: movie.background ?? undefined,
      ...previewFields(imdbId, { ...movie, description: movie.overview || movie.description }),
      releaseInfo: movie.year ? String(movie.year) : undefined,
    },
  });
}

export async function seriesMeta(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  const imdbId = cleanImdbId(c.req.param("imdbId"));
  if (!/^tt\d{7,10}$/.test(imdbId)) return c.json({ meta: null }, 404);
  const series = await getSeriesMeta(c.env.MEDIAHUB_KV, imdbId);
  if (!series) return c.json({ meta: null }, 404);
  return c.json({
    meta: {
      id: series.imdbId,
      type: "series",
      name: series.title,
      poster: series.poster ?? undefined,
      background: series.background ?? undefined,
      description: series.overview,
      releaseInfo: series.year ? String(series.year) : undefined,
      videos: series.videos,
    },
  });
}
