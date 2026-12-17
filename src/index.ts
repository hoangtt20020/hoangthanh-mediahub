import { Hono } from "hono";
import { cors } from "hono/cors";
import { errorMessage, log } from "./lib/log";
import type { Bindings } from "./lib/types";
import { movieCatalog, ratedCatalog, seriesCatalog } from "./routes/catalog";
import { adminPage } from "./routes/admin";
import { adminLibraries, denyPublicRefresh, manualReindex, refreshTokenJob, unmatchedDiagnostics } from "./routes/internal";
import { manifest } from "./routes/manifest";
import { movieMeta, seriesMeta } from "./routes/meta";
import { movieProxy, seriesProxy } from "./routes/proxy";
import { movieStream, seriesStream } from "./routes/stream";
import { reindexDrive } from "./services/reindex";

const app = new Hono<{ Bindings: Bindings }>();

app.use("*", cors({ origin: "*", allowMethods: ["GET", "HEAD", "POST", "PUT", "OPTIONS"], allowHeaders: ["Authorization", "Content-Type"] }));
app.get("/", (c) => c.json({ name: "HoangThanh MediaHub", manifest: "/manifest.json" }));
app.get("/admin", adminPage);
app.get("/manifest.json", manifest);
app.get("/catalog/movie/mediahub-imdb.json", ratedCatalog);
app.get("/catalog/movie/mediahub-imdb/:extra", ratedCatalog);
  app.get("/catalog/movie/hoangthanh-mediahub.json", movieCatalog);
  app.get("/catalog/series/hoangthanh-mediahub-series.json", seriesCatalog);
  app.get("/catalog/movie/hoangthanh-mediahub/:extra", movieCatalog);
  app.get("/catalog/series/hoangthanh-mediahub-series/:extra", seriesCatalog);
  app.get("/meta/movie/:imdbId", movieMeta);
  app.get("/meta/series/:imdbId", seriesMeta);
  app.get("/stream/movie/:imdbId", movieStream);
  app.get("/stream/series/:videoId", seriesStream);
  app.get("/proxy/movie/:imdbId{tt[0-9]+}", movieProxy);
  app.on("HEAD", "/proxy/movie/:imdbId{tt[0-9]+}", movieProxy);
  app.get("/proxy/series/:imdbId/:season/:episode", seriesProxy);
  app.on("HEAD", "/proxy/series/:imdbId/:season/:episode", seriesProxy);
app.get("/reindex", manualReindex);
app.post("/reindex", manualReindex);
app.get("/admin/libraries", adminLibraries);
app.put("/admin/libraries", adminLibraries);
app.get("/admin/unmatched", unmatchedDiagnostics);
app.all("/internal/refresh-token", denyPublicRefresh);
app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((error, c) => {
  log("error", "request_failed", { path: c.req.path, error: errorMessage(error) });
  return c.json({ error: "Internal server error" }, 500);
});

export { app };

export default {
  fetch(request, env, ctx): Promise<Response> {
    return Promise.resolve(app.fetch(request, env, ctx));
  },
  async scheduled(event, env, ctx): Promise<void> {
    if (event.cron === "*/15 * * * *") {
      ctx.waitUntil(
        refreshTokenJob(env).catch((error: unknown) => {
          log("error", "scheduled_token_refresh_failed", { error: errorMessage(error) });
        }),
      );
      return;
    }
    if (event.cron === "17 2 * * *") {
      ctx.waitUntil(
        reindexDrive(env).catch((error: unknown) => {
          log("error", "scheduled_reindex_failed", { error: errorMessage(error) });
        }),
      );
      return;
    }
    log("warn", "unknown_cron", { cron: event.cron });
  },
} satisfies ExportedHandler<Bindings>;
