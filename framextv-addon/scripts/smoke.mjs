import assert from "node:assert/strict";

const base = process.argv[2]?.replace(/\/$/, "");
assert(base && /^https?:\/\//.test(base), "Pass the actual addon base URL");
const checks = [];
async function json(path) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(60_000) });
  assert.equal(response.status, 200, `${path}: HTTP ${response.status}`);
  assert.equal(response.headers.get("access-control-allow-origin"), "*", "CORS missing");
  return response.json();
}
async function check(name, run) {
  const value = await run();
  checks.push({ name, status: "PASS", ...value });
  console.log(JSON.stringify(checks.at(-1)));
}

await check("manifest", async () => {
  const manifest = await json("/manifest.json");
  assert.equal(manifest.id, "com.hoangthanh.framextv");
  assert.equal(manifest.version, "1.4.0");
  return { version: manifest.version };
});
const first = await json("/catalog/movie/framextv-movies.json");
await check("movie-page-1", async () => {
  assert.equal(first.metas.length, 100);
  return { movies: first.metas.length };
});
await check("movie-page-2", async () => {
  const next = await json("/catalog/movie/framextv-movies/skip=100.json");
  assert.equal(next.metas.length, 100);
  const ids = new Set(first.metas.map((meta) => meta.id));
  assert(next.metas.every((meta) => !ids.has(meta.id)), "Overlapping catalog pages");
  return { movies: next.metas.length };
});
await check("series-catalog", async () => {
  const series = await json("/catalog/series/framextv-series.json");
  assert.equal(series.metas.length, 100);
  return { series: series.metas.length };
});
await check("search", async () => {
  const search = await json("/catalog/movie/framextv-movies/search=Fight%20Club.json");
  assert(search.metas.some((meta) => meta.id === "framex:movie:550"));
  return { results: search.metas.length };
});
await check("movie-metadata", async () => {
  const { meta } = await json("/meta/movie/framex:movie:550.json");
  assert.equal(meta.name, "Fight Club");
  return { title: meta.name };
});
await check("series-episodes", async () => {
  const { meta } = await json("/meta/series/framex:series:1399.json");
  assert(meta.videos.some((video) => video.id === "framex:series:1399:1:1"));
  assert(meta.videos.some((video) => video.id === "framex:series:1399:8:6"));
  return { episodes: meta.videos.length };
});
const movieStreams = await json("/stream/movie/framex:movie:550.json");
await check("movie-streams", async () => {
  assert(movieStreams.streams.length > 0, "Upstream returned no movie streams");
  assert(movieStreams.streams.every((stream) => stream.url.startsWith("https://")));
  return { sources: movieStreams.streams.length };
});
await check("series-streams", async () => {
  const { streams } = await json("/stream/series/framex:series:1399:1:1.json");
  assert(streams.length > 0, "Upstream returned no series streams");
  return { sources: streams.length };
});
await check("subtitles", async () => {
  const { subtitles } = await json("/subtitles/movie/framex:movie:550.json");
  assert(subtitles.length > 0);
  return { subtitles: subtitles.length };
});

async function readLimited(response, maximum) {
  assert(response.ok, `Media HTTP ${response.status}`);
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (size < maximum) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, maximum - size);
      size += chunk.length;
      chunks.push(chunk);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
}

await check("hls-video-data", async () => {
  // Read only a small playlist and 1024 media bytes. Never download a film.
  const source = movieStreams.streams.find((stream) => stream.url.includes(".m3u8"));
  assert(source, "No HLS sample source available");
  const headers = source.behaviorHints?.proxyHeaders?.request || {};
  let url = source.url;
  for (let depth = 0; depth < 4; depth++) {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    const playlist = (await readLimited(response, 256 * 1024)).toString("utf8");
    assert(playlist.startsWith("#EXTM3U"), "Not an HLS playlist");
    const reference = playlist.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#"));
    assert(reference, "Empty HLS playlist");
    const next = new URL(reference.trim(), url).href;
    if (playlist.includes("#EXT-X-STREAM-INF:")) { url = next; continue; }
    const segment = await fetch(next, { headers: { ...headers, Range: "bytes=0-1023" }, signal: AbortSignal.timeout(20_000) });
    const bytes = await readLimited(segment, 1024);
    assert.equal(bytes.length, 1024);
    return { playlist: "PASS", mediaBytes: bytes.length, http: segment.status, host: new URL(next).hostname };
  }
  throw new Error("HLS nesting limit exceeded");
});
async function highResolutionSample(id, title) {
  const { streams } = await json(`/stream/movie/framex:movie:${id}.json`);
  const valkyrie = streams.filter((stream) => stream.name === "FrameXTV · valkyrie");
  const automatic = valkyrie.find((stream) => stream.title.endsWith("\nAuto / Valkyrie"));
  const fourK = valkyrie.find((stream) => /\n(?:4k|2160p) \/ Valkyrie$/i.test(stream.title));
  assert(automatic && fourK, `${title} sample has no Valkyrie Auto/4K source`);
  const headers = automatic.behaviorHints?.proxyHeaders?.request || {};
  const masterResponse = await fetch(automatic.url, { headers, signal: AbortSignal.timeout(20_000) });
  const master = (await readLimited(masterResponse, 256 * 1024)).toString("utf8");
  assert(master.startsWith("#EXTM3U"));
  const resolutions = [...master.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map((match) => ({ width: Number(match[1]), height: Number(match[2]) }));
  assert(resolutions.some((resolution) => resolution.height > 1080), "Master has no variant above 1080p");
  const variantResponse = await fetch(fourK.url, {
    headers: fourK.behaviorHints?.proxyHeaders?.request || {}, signal: AbortSignal.timeout(20_000),
  });
  const variant = (await readLimited(variantResponse, 256 * 1024)).toString("utf8");
  assert(variant.startsWith("#EXTM3U") && variant.includes("#EXTINF:"), "4K media playlist invalid");
  const reference = variant.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#"));
  assert(reference, "4K playlist has no media segment");
  const segment = await fetch(new URL(reference.trim(), fourK.url), {
    headers: { ...fourK.behaviorHints?.proxyHeaders?.request, Range: "bytes=0-1023" },
    signal: AbortSignal.timeout(20_000),
  });
  const bytes = await readLimited(segment, 1024);
  assert.equal(bytes.length, 1024);
  return { title, sources: valkyrie.length, resolutions, playlistHttp: variantResponse.status,
    mediaHttp: segment.status, mediaBytes: bytes.length };
}
await check("valkyrie-4k", () => highResolutionSample("157336", "Interstellar"));
await check("spider-man-web-2160p-regression", () => highResolutionSample("969681", "Spider-Man: Brand New Day"));
console.log(JSON.stringify({ base, passed: checks.length, failed: 0 }));
