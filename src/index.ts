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
import { linkId, registry, manageViewers } from "./viewers";
import { createRemoteJWKSet, jwtVerify } from "jose";
export { ViewerRegistry } from "./viewers";

const app = new Hono<{ Bindings: Bindings }>();

app.use("*", cors({ origin: "*", allowMethods: ["GET", "HEAD", "POST", "PUT", "OPTIONS"], allowHeaders: ["Authorization", "Content-Type"] }));
app.get("/", (c) => c.json({ name: "HoangThanh MediaHub" }));
app.get("/admin", adminPage);
const media = new Hono<{ Bindings: Bindings }>();
media.get("/manifest.json", manifest);
media.get("/catalog/movie/mediahub-imdb.json", ratedCatalog);
media.get("/catalog/movie/mediahub-imdb/:extra", ratedCatalog);
media.get("/catalog/movie/hoangthanh-mediahub.json", movieCatalog);
media.get("/catalog/series/hoangthanh-mediahub-series.json", seriesCatalog);
media.get("/catalog/movie/hoangthanh-mediahub/:extra", movieCatalog);
media.get("/catalog/series/hoangthanh-mediahub-series/:extra", seriesCatalog);
media.get("/meta/movie/:imdbId", movieMeta);
media.get("/meta/series/:imdbId", seriesMeta);
media.get("/stream/movie/:imdbId", movieStream);
media.get("/stream/series/:videoId", seriesStream);
media.get("/proxy/movie/:imdbId{tt[0-9]+}", movieProxy);
media.on("HEAD", "/proxy/movie/:imdbId{tt[0-9]+}", movieProxy);
media.get("/proxy/series/:imdbId/:season/:episode", seriesProxy);
media.on("HEAD", "/proxy/series/:imdbId/:season/:episode", seriesProxy);
app.get("/reindex", manualReindex);
app.use("/v/:token/*", async (c,next) => {
  c.header("Cache-Control","private, no-store");
  c.header("Referrer-Policy","no-referrer");
  const token = c.req.param("token");
  if (!token || !/^[a-f0-9-]{72}$/.test(token)) return c.json({error:"Link không hợp lệ"},403);
  const id = await linkId(token);
  const grant = await registry(c.env).fetch("https://registry/" + id);
  if (!grant.ok) return c.json({error:"Link không còn hiệu lực"},403);
  await next();
  c.header("Cache-Control","private, no-store");
});
app.route("/v/:token", media);
app.get("/admin/viewers", manageViewers);
app.post("/admin/viewers", manageViewers);
app.delete("/admin/viewers/:id", manageViewers);

const issuer = "https://token.actions.githubusercontent.com";
const jwks = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"));
app.use("/build/*", async (c,next) => {
  c.header("Cache-Control","private, no-store");
  try {
    const {payload} = await jwtVerify(c.req.header("Authorization")?.replace(/^Bearer /,"") ?? "", jwks, {
      issuer, audience:"mediahub-posters", algorithms:["RS256"],
    });
    if (payload.repository_id !== "1354522605" ||
        payload.repository_owner_id !== "305374908" ||
        payload.ref !== "refs/heads/main" ||
        payload.workflow_ref !== "hoangtt20020/hoangthanh-mediahub/.github/workflows/deploy.yml@refs/heads/main" ||
        !["push", "schedule", "workflow_dispatch"].includes(String(payload.event_name))) {
      log("warn", "poster_build_claims_rejected");
      return c.json({error:"Forbidden"},403);
    }
  } catch (error) {
    if (c.req.header("Authorization")) log("warn", "poster_build_verification_failed", {error: error instanceof Error ? error.name : "UnknownError"});
    return c.json({error:"Forbidden"},403);
  }
  await next();
  c.header("Cache-Control","private, no-store");
});
app.get("/build/catalog/movie/hoangthanh-mediahub/:extra",movieCatalog);
app.get("/build/meta/movie/:imdbId",movieMeta);
app.post("/reindex", manualReindex);
app.get("/admin/libraries", adminLibraries);
app.put("/admin/libraries", adminLibraries);
app.get("/admin/unmatched", unmatchedDiagnostics);
app.all("/internal/refresh-token", denyPublicRefresh);
app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((error, c) => {
  log("error", "request_failed", { area: c.req.path.split("/")[1], error: error.name });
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
