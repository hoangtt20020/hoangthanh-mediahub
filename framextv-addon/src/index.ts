import { Hono } from "hono";
import { cors } from "hono/cors";
import { catalog } from "./catalog";
import { createClient, UpstreamError } from "./framex";
import { mediaType, parseId } from "./identity";
import { metadata } from "./metadata";
import { streamResults } from "./streams";

export const app = new Hono();
app.use("*", cors({ origin: "*", allowMethods: ["GET", "HEAD", "OPTIONS"] }));
app.get("/", (c) => c.json({ name: "HoangThanh FrameXTV", version: "1.4.0", manifest: new URL("/manifest.json", c.req.url).href }));
app.get("/manifest.json", (c) => c.json({
  id: "com.hoangthanh.framextv", version: "1.4.0", name: "HoangThanh FrameXTV",
  description: "Catalog phim lẻ và phim bộ từ FrameXTV. Addon độc lập, không phải sản phẩm chính thức của FrameXTV.",
  resources: ["catalog", "meta", "stream", "subtitles"], types: ["movie", "series"], idPrefixes: ["framex:"],
  catalogs: [
    { type: "movie", id: "framextv-movies", name: "FrameXTV · Phim lẻ", extra: [{ name: "search" }, { name: "skip" }] },
    { type: "series", id: "framextv-series", name: "FrameXTV · Phim bộ", extra: [{ name: "search" }, { name: "skip" }] },
  ],
}));

app.get("/catalog/:type/:catalogId/:extra?", async (c) => {
  const type = mediaType(c.req.param("type"));
  const extra = c.req.param("extra");
  const id = c.req.param("catalogId");
  if (!type || (extra ? id !== `framextv-${type === "movie" ? "movies" : "series"}` :
    id !== `framextv-${type === "movie" ? "movies" : "series"}.json`)) return c.notFound();
  const url = new URL(c.req.url);
  const segment = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  if (extra !== undefined && !segment.endsWith(".json")) return c.notFound();
  const params = new URLSearchParams(extra === undefined ? "" : segment.slice(0, -5));
  const skipText = params.get("skip") ?? c.req.query("skip") ?? "0";
  const skip = Number(skipText);
  if (!/^\d+$/.test(skipText) || !Number.isSafeInteger(skip) || skip > 100_000) return c.json({ error: "Invalid skip" }, 400);
  const search = (params.get("search") ?? c.req.query("search") ?? "").trim();
  if (search.length > 200) return c.json({ error: "Search too long" }, 400);
  const metas = await catalog(await createClient(), type, skip, search);
  c.header("Cache-Control", "public, max-age=120");
  return c.json({ metas });
});

app.get("/meta/:type/:id", async (c) => {
  if (!c.req.param("id").endsWith(".json")) return c.notFound();
  const identity = parseId(c.req.param("id").slice(0, -5));
  if (!identity || identity.type !== c.req.param("type") || identity.episode !== undefined) return c.notFound();
  const meta = await metadata(await createClient(), identity);
  if (!meta) return c.json({ meta: null }, 404);
  c.header("Cache-Control", "public, max-age=300");
  return c.json({ meta });
});

app.get("/:resource/:type/:id", async (c) => {
  const resource = c.req.param("resource");
  if (resource !== "stream" && resource !== "subtitles") return c.notFound();
  const id = c.req.param("id");
  if (!id.endsWith(".json")) return c.notFound();
  const identity = parseId(id.slice(0, -5));
  c.header("Cache-Control", "no-store");
  if (!identity || identity.type !== c.req.param("type")) return c.json({ [resource === "stream" ? "streams" : "subtitles"]: [] });
  const client = await createClient();
  const payload = await streamResults(client, identity);
  const diagnostics = c.req.query("diagnostics") === "1" ? { diagnostics: client.diagnostics } : {};
  return c.json(resource === "stream" ? { streams: payload.streams, ...diagnostics } : { subtitles: payload.subtitles, ...diagnostics });
});

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((error, c) => {
  console.warn(JSON.stringify({ event: "framextv_request_failed", path: c.req.path, upstream: error instanceof UpstreamError }));
  return c.json({ error: "FrameXTV tạm thời không phản hồi; vui lòng thử lại." }, 503);
});
export default { fetch: app.fetch };
