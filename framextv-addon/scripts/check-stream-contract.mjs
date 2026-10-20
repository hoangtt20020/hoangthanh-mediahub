import assert from "node:assert/strict";

const base = process.argv[2]?.replace(/\/$/, "");
assert(base && /^https:\/\//.test(base), "Pass the actual deployed HTTPS base URL");
async function json(path) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(60_000) });
  assert.equal(response.status, 200, `HTTP ${response.status}`);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  return response.json();
}
const manifest = await json("/manifest.json");
assert.equal(manifest.version, "1.3.0");
console.log(JSON.stringify({ check: "manifest", status: "PASS", version: manifest.version }));
function rank(text) {
  const quality = text.split("\n").at(-1);
  return /\b(?:4k|uhd)\b/i.test(quality) ? 2160 : /\b2k\b/i.test(quality) ? 1440 : Number(quality.match(/\b(\d{3,4})p?\b/i)?.[1] || 0);
}
for (const [type, id, title] of [
  ["movie", "969681", "Spider-Man: Brand New Day"],
  ["movie", "157336", "Interstellar"],
  ["series", "1399:1:1", "Game of Thrones S01E01"],
]) {
  const { streams } = await json(`/stream/${type}/framex:${type}:${id}.json`);
  assert(Array.isArray(streams) && streams.length > 0, "No playable source returned");
  const urls = new Set();
  for (let i = 0; i < streams.length; i++) {
    const stream = streams[i];
    assert.equal(new URL(stream.url).protocol, "https:");
    assert.equal(typeof stream.name, "string");
    assert.equal(typeof stream.title, "string");
    assert.equal(stream.description, stream.title);
    assert.equal(typeof stream.behaviorHints.notWebReady, "boolean");
    if (stream.behaviorHints.proxyHeaders) assert.equal(stream.behaviorHints.notWebReady, true);
    assert(!urls.has(stream.url), "Duplicate playback URL");
    urls.add(stream.url);
    if (i) assert(rank(streams[i - 1].title) >= rank(stream.title), "Higher quality was sorted behind a fallback");
  }
  console.log(JSON.stringify({ check: "stream-contract", status: "PASS", title, sources: streams.length,
    labels: streams.map((stream) => ({ provider: stream.name, quality: stream.title.split("\n").at(-1) })),
    // Observation only: a valid response does not prove that upstream offers 4K.
    upstreamHas4K: streams.some((stream) => rank(stream.title) >= 2160) }));
}
