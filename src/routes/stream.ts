import type { Context } from "hono";
import type { Bindings } from "../lib/types";
import { getMovie, getSeriesFiles } from "../services/cache";

export async function movieStream(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  const imdbId = (c.req.param("imdbId") ?? "").replace(/\.json$/i, "").toLowerCase();
  if (!/^tt\d{7,10}$/.test(imdbId)) return c.json({ streams: [] });
  const movie = await getMovie(c.env.MEDIAHUB_KV, imdbId);
  if (!movie) return c.json({ streams: [] });
  const origin = c.req.url.split("/stream/")[0];
  return c.json({
    streams: [{
      url: `${origin}/proxy/movie/${encodeURIComponent(imdbId)}`,
      name: "HoangThanh MediaHub",
      title: `${movie.title}${movie.year ? ` (${movie.year})` : ""}`,
      behaviorHints: { notWebReady: false },
    }],
  });
}

export async function seriesStream(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  const videoId = (c.req.param("videoId") ?? "").replace(/\.json$/i, "").toLowerCase();
  const match = videoId.match(/^(tt\d{7,10}):(\d{1,2}):(\d{1,4})$/);
  if (!match?.[1] || !match[2] || !match[3]) return c.json({ streams: [] });
  const imdbId = match[1];
  const season = Number(match[2]);
  const episode = Number(match[3]);
  const files = await getSeriesFiles(c.env.MEDIAHUB_KV, imdbId);
  const file = files?.episodes[`${season}:${episode}`];
  if (!file) return c.json({ streams: [] });
  const origin = c.req.url.split("/stream/")[0];
  return c.json({
    streams: [{
      url: `${origin}/proxy/series/${encodeURIComponent(imdbId)}/${season}/${episode}`,
      name: "HoangThanh MediaHub",
      title: file.title,
      meta: { season, episode },
      behaviorHints: { notWebReady: false },
    }],
  });
}
