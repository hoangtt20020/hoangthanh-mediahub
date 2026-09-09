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
  const entries = type === "movie"
    ? await getCatalog(c.env.MEDIAHUB_KV)
    : await getSeriesCatalog(c.env.MEDIAHUB_KV);
  const search = (c.req.query("search") ?? "").trim().toLocaleLowerCase("vi");
  const requestedSkip = Number.parseInt(c.req.query("skip") ?? "0", 10);
  const skip = Number.isFinite(requestedSkip) && requestedSkip > 0 ? requestedSkip : 0;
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
  return c.json({ metas });
}

export function movieCatalog(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  return catalogResponse(c, "movie");
}

export function seriesCatalog(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  return catalogResponse(c, "series");
}
