// Migrate public previews at deploy time, without writing Drive mappings or using an admin secret.
import { mkdir, writeFile } from "node:fs/promises";
import { renderPoster } from "./rated-poster.mjs";
import { cinemetaExtras } from "../src/lib/movie-preview.ts";

const base = "https://hoangthanh-mediahub.hoangthanh-media-hub.workers.dev";
async function retry(work) {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); } catch (error) {
      if (attempt === 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
    }
  }
}
let buildPrefix = "";
const headers = {};
const manifestProbe = await retry(() => fetch(base + "/manifest.json", { signal: AbortSignal.timeout(15000) }));
if (manifestProbe.status === 404 || manifestProbe.status === 403) {
  buildPrefix = "/build";
  const endpoint = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  endpoint.searchParams.set("audience", "mediahub-posters");
  const identity = await fetch(endpoint, {headers:{Authorization:"Bearer " + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
  if (!identity.ok) throw new Error("Cannot obtain workflow identity");
  headers.Authorization = "Bearer " + (await identity.json()).value;
}
async function read(path) {
  return retry(async () => {
    const res = await fetch(base + buildPrefix + path, { headers, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`MediaHub HTTP ${res.status} reading ${buildPrefix + path}`);
    return res.json();
  });
}
const ids = new Map();
for (let skip = 0; ; skip += 100) {
  const { metas } = await read(`/catalog/movie/hoangthanh-mediahub/skip=${skip}.json`);
  const previous = ids.size;
  for (const item of metas) {
    if (/^tt\d{7,10}$/.test(item.id)) ids.set(item.id, item);
  }
  if (metas.length < 100) break;
  if (ids.size === previous) throw new Error("Catalog pagination stalled");
}
const entries = [...ids.values()];
const snapshot = {};
const posterDir = new URL("../public/posters/", import.meta.url);
await mkdir(posterDir, { recursive: true });
let unavailable = 0;
for (let i = 0; i < entries.length; i += 6) {
  await Promise.all(entries.slice(i, i + 6).map(async item => {
    const { meta } = await read(`/meta/movie/${item.id}.json`);
    let extra;
    try { extra = await retry(() => cinemetaExtras(item.id)); }
    catch { unavailable++; extra = {}; }
    const rating = extra.imdbRating || item.imdbRating;
    const source = meta?.poster;
    let ratedPoster;
    try { ratedPoster = await retry(() => renderPoster(item.id, source, rating, posterDir)); }
    catch (error) { console.warn(String(error)); }
    snapshot[item.id] = {
      ratedPoster, posterSource: ratedPoster ? source : undefined, posterRating: ratedPoster ? rating : undefined,
      description: meta?.description || item.description || extra.description,
      genres: meta?.genres ?? item.genres ?? extra.genres,
      runtime: meta?.runtime || item.runtime || extra.runtime,
      imdbRating: extra.imdbRating || item.imdbRating,
    };
  }));
}
if (entries.length && unavailable === entries.length) throw new Error("Cinemeta unavailable");
await writeFile(new URL("../src/lib/legacy-previews.json", import.meta.url), JSON.stringify(snapshot));
console.log(JSON.stringify({ movies: entries.length, rated: Object.values(snapshot).filter(v => v.imdbRating).length,
  posters: Object.values(snapshot).filter(v => v.ratedPoster).length, unavailable }));
