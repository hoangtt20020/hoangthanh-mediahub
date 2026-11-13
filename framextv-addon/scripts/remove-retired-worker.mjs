import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const target = "hoangthanh-framextv";
const preserved = "hoangthanh-mediahub";
assert.notEqual(target, preserved);
assert.equal(JSON.parse(readFileSync("wrangler.jsonc", "utf8")).name, target);
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
assert(account && /^[a-f0-9]{32}$/i.test(account), "Missing valid Cloudflare account");
assert(token, "Missing Cloudflare API token");
const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers`;
async function api(path, method = "GET", allowMissing = false) {
  // There is precisely one permitted mutation. No KV, secrets, or MediaHub writes.
  assert(method === "GET" || (method === "DELETE" && path === `/services/${target}?force=false`));
  const response = await fetch(base + path, {
    method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(30000), redirect: "error",
  });
  if (allowMissing && response.status === 404) { await response.body?.cancel(); return null; }
  const data = await response.json();
  assert(response.ok && data.success, `Cloudflare HTTP ${response.status}; codes: ${(data.errors || []).map((item) => item.code).join(",")}`);
  return data.result;
}
async function mediaHubSnapshot() {
  return {
    service: await api(`/services/${preserved}`),
    settings: await api(`/scripts/${preserved}/settings`),
    deployments: await api(`/scripts/${preserved}/deployments`),
  };
}
const before = await mediaHubSnapshot();
assert.equal(before.service.id, preserved);
const service = await api(`/services/${target}`, "GET", true);
if (service) {
  assert.equal(service.id, target);
  const settings = await api(`/scripts/${target}/settings`);
  assert(Array.isArray(settings.bindings) && settings.bindings.length === 0,
    "Unexpected FrameXTV bindings; stop rather than touch any data");
  assert(!before.settings.bindings?.some((binding) => binding.service === target),
    "MediaHub depends on FrameXTV; deletion stopped");
  console.log(JSON.stringify({ step: "validated-target", worker: target, bindings: 0, preservedWorker: preserved }));
  // Wrangler delete also enumerates/removes legacy Workers Sites KV namespaces.
  // Use the exact service operation with force=false to leave ALL KV untouched.
  await api(`/services/${target}?force=false`, "DELETE");
}
assert.equal(await api(`/services/${target}`, "GET", true), null, "FrameXTV still exists");
assert.deepEqual(await mediaHubSnapshot(), before, "MediaHub metadata changed during cleanup");
console.log(JSON.stringify({ step: "verified-removal", deletedWorker: target,
  workerAbsent: true, mediaHubServiceSettingsDeploymentsUnchanged: true, kvMutations: 0 }));
