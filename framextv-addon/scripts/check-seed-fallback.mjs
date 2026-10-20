import assert from "node:assert/strict";

const base = process.argv[2]?.replace(/\/$/, "");
assert(base && /^https:\/\//.test(base), "Pass actual deployed HTTPS URL");
const manifestResponse = await fetch(base + "/manifest.json", { signal: AbortSignal.timeout(15000) });
assert.equal(manifestResponse.status, 200);
const manifest = await manifestResponse.json();
assert.equal(manifest.version, "1.4.0");
const start = Date.now();
const response = await fetch(base + "/stream/movie/framex:movie:969681.json?diagnostics=1", { signal: AbortSignal.timeout(40000) });
assert.equal(response.status, 200);
assert.equal(response.headers.get("access-control-allow-origin"), "*");
const payload = await response.json();
assert(Array.isArray(payload.streams) && payload.streams.length);
const seeds = payload.diagnostics.filter((item) => item.stage === "/seed");
assert(seeds.length <= 3, "Too many seed requests");
const retries = payload.diagnostics.filter((item) => item.stage === "seed_retry");
const labels = payload.streams.map((stream) => {
  assert.equal(new URL(stream.url).protocol, "https:");
  assert.equal(stream.description, stream.title);
  const quality = stream.title.split("\n").at(-1);
  const provider = stream.name.split(" · ").at(-1);
  assert(quality.includes(" / " + provider[0].toUpperCase() + provider.slice(1)), "Provider missing from quality label");
  return { provider, label: quality };
});
const exhausted = retries.some((item) => ["attempts_exhausted", "retry_after_exceeds_budget"].includes(item.reason));
if (seeds.some((item) => item.status === 429) && exhausted) {
  assert(labels.some((item) => ["giant", "titan"].includes(item.provider)), "1080p fallback missing");
  assert(labels.every((item) => item.provider !== "valkyrie"), "Should not call the rate-limited extractor again");
}
console.log(JSON.stringify({ check: "seed-retry-and-fallback", status: "PASS", version: manifest.version,
  http: response.status, elapsedMs: Date.now() - start, seedAttempts: seeds.length,
  seedHttp: seeds.map((item) => item.status), retries, labels,
  upstreamHas4K: labels.some((item) => item.label.startsWith("4K /")) }));
