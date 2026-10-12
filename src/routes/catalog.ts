import type { Context } from "hono";
import type { Bindings } from "../lib/types";
import { getCatalog, getSeriesCatalog } from "../services/cache";

// Stremio clients use 100 as the standard catalog page size and stop
// requesting more pages when a response contains fewer than 100 items.
const PAGE_SIZE = 100;

async function catalogResponse(
  c: Context<{ Bindings: Bindings }>,
  type: "movie" | "series",
): Promise<Response> {
  // Read the raw URL segment: Hono's param() decodes percent escapes, which
  // would turn an encoded '&' in a search title into an argument separator.
  const url = new URL(c.req.url);
  const pathExtra = c.req.param("extra") === undefined
    ? null
    : url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  if (pathExtra !== null && !pathExtra.endsWith(".json")) {
    return c.json({ error: "Not found" }, 404);
  }
  const extras = new URLSearchParams(pathExtra?.slice(0, -5) ?? "");
  const search = (extras.get("search") ?? c.req.query("search") ?? "").trim().toLocaleLowerCase("vi");
  const skipValue = extras.get("skip") ?? c.req.query("skip") ?? "0";
  const skip = Number(skipValue);
  if (!/^\d+$/.test(skipValue) || !Number.isSafeInteger(skip)) {
    return c.json({ error: "skip must be a non-negative integer" }, 400);
  }
  const entries = type === "movie"
    ? await getCatalog(c.env.MEDIAHUB_KV)
    : await getSeriesCatalog(c.env.MEDIAHUB_KV);
  const filtered = search
    ? entries.filter((entry) => entry.title.toLocaleLowerCase("vi").includes(search))
    : entries;
  const metas = filtered.slice(skip, skip + PAGE_SIZE).map((entry) => ({
    id: entry.imdbId,
    type,
    name: entry.title,
    poster: entry.poster ?? undefined,
    releaseInfo: entry.year ? String(entry.year) : undefined,
  }));
  c.header("Cache-Control", "no-cache");
  return c.json({ metas });
}

export function movieCatalog(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  return catalogResponse(c, "movie");
}

export function seriesCatalog(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  return catalogResponse(c, "series");
}
