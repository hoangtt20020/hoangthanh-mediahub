import type { Context } from "hono";
import { errorMessage, log } from "../lib/log";
import type { Bindings } from "../lib/types";
import { getAccessToken, getMovie, getSeriesFiles } from "../services/cache";
import { driveMediaUrl } from "../services/gdrive";

const FORWARDED_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
] as const;

async function proxyDrive(
  c: Context<{ Bindings: Bindings }>,
  driveFileId: string,
  logId: string,
): Promise<Response> {
  const token = await getAccessToken(c.env.MEDIAHUB_KV);
  if (!token) {
    log("error", "proxy_token_missing", { id: logId });
    return c.json({ error: "Google Drive access token is unavailable" }, 503);
  }

  const remainingMs = token.expiresAt - Date.now();
  if (remainingMs <= 20 * 60 * 1000) {
    log("warn", "proxy_token_near_expiry", { id: logId, remainingSeconds: Math.floor(remainingMs / 1000) });
  }
  const upstreamHeaders = new Headers({ authorization: `Bearer ${token.accessToken}` });
  const range = c.req.header("range");
  if (range) upstreamHeaders.set("range", range);

  try {
    const upstream = await fetch(driveMediaUrl(driveFileId), {
      method: c.req.method === "HEAD" ? "HEAD" : "GET",
      headers: upstreamHeaders,
    });
    if (upstream.status === 401) {
      log("error", "proxy_gdrive_unauthorized", { id: logId });
    } else if (!upstream.ok && upstream.status !== 206) {
      log("error", "proxy_gdrive_error", { id: logId, status: upstream.status });
    }

    const headers = new Headers();
    if (!upstream.ok) {
      await upstream.body?.cancel();
      const range = upstream.headers.get("content-range");
      if (upstream.status === 416 && range) headers.set("content-range", range);
      return new Response(null, {status:upstream.status,headers});
    }
    for (const name of FORWARDED_HEADERS) {
      const value = upstream.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    headers.set("accept-ranges", upstream.headers.get("accept-ranges") ?? "bytes");
    headers.set("access-control-allow-origin", "*");
    headers.set("access-control-expose-headers", "Content-Length, Content-Range, Accept-Ranges");
    return new Response(c.req.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (error) {
    log("error", "proxy_fetch_failed", { id: logId, error: errorMessage(error) });
    return c.json({ error: "Unable to reach Google Drive" }, 502);
  }
}

export async function movieProxy(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  const imdbId = (c.req.param("imdbId") ?? "").toLowerCase();
  if (!/^tt\d{7,10}$/.test(imdbId)) return c.json({ error: "Movie not found" }, 404);
  const movie = await getMovie(c.env.MEDIAHUB_KV, imdbId);
  if (!movie) return c.json({ error: "Movie not found" }, 404);
  return proxyDrive(c, movie.driveFileId, `movie:${imdbId}`);
}

export async function seriesProxy(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  const imdbId = (c.req.param("imdbId") ?? "").toLowerCase();
  const season = Number(c.req.param("season"));
  const episode = Number(c.req.param("episode"));
  if (!/^tt\d{7,10}$/.test(imdbId) || !Number.isInteger(season) || !Number.isInteger(episode)) {
    return c.json({ error: "Episode not found" }, 404);
  }
  const files = await getSeriesFiles(c.env.MEDIAHUB_KV, imdbId);
  const file = files?.episodes[`${season}:${episode}`];
  if (!file) return c.json({ error: "Episode not found" }, 404);
  return proxyDrive(c, file.driveFileId, `series:${imdbId}:${season}:${episode}`);
}
