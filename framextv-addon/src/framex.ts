import type { ApiEnvelope, ApiStreams } from "./types";
import { FRAMEXTV_HEADERS, MetadataHttpError } from "./http";
import { normalizeStreams } from "./source-quality";

export const API_ORIGINS = [
  "https://api.framextv.tech",
  "https://api.framextv.xyz",
  "https://api.framextv.cc",
] as const;
export const PROVIDERS = ["giant", "titan", "valkyrie"] as const;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

export class UpstreamError extends Error {}

async function boundedText(response: Response): Promise<string> {
  if (!response.body) throw new UpstreamError("Empty response");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        await reader.cancel();
        throw new UpstreamError("Response exceeds JSON limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

async function boundedJson(response: Response): Promise<unknown> {
  return JSON.parse(await boundedText(response));
}

export class FramexClient {
  private requests = 0;
  readonly diagnostics: { stage: string; status?: number; reason?: string; attempt?: number; waitMs?: number }[] = [];
  constructor(private readonly fetcher: typeof fetch = fetch, private readonly cache?: Cache) {}

  // Only the two public metadata services used by the FrameXTV web player.
  // No user-supplied origins, redirects, video bodies or authorization cookies.
  async webMetadata(url: string, init: RequestInit, text = false): Promise<unknown> {
    const target = new URL(url);
    if (!["https://api.wecollege.net", "https://enc-dec.app"].includes(target.origin) ||
      target.username || target.password || this.requests >= 40) throw new UpstreamError("Metadata request unavailable");
    this.requests += 1;
    const response = await this.fetcher.call(globalThis, url, { ...init, redirect: "manual" });
    this.diagnostics.push({ stage: target.pathname, status: response.status });
    if (!response.ok) {
      await response.body?.cancel();
      throw new MetadataHttpError(response.status, response.headers.get("Retry-After"));
    }
    return text ? boundedText(response) : boundedJson(response);
  }

  async webStreams(params: Record<string, string>, load: () => Promise<ApiStreams>): Promise<ApiStreams> {
    const key = new Request(`https://framextv-cache.invalid/web-v1/valkyrie?${new URLSearchParams(params)}`);
    if (this.cache) {
      try {
        const hit = await this.cache.match(key);
        if (hit) {
          const value = await boundedJson(hit) as ApiStreams;
          if (value.success && Array.isArray(value.sources) && value.sources.length) return value;
        }
      } catch { /* Cache is optional. */ }
    }
    const value = await load();
    if (value.success && value.sources.length && this.cache) {
      try { await this.cache.put(key, Response.json(value, { headers: { "Cache-Control": "public, max-age=30" } })); }
      catch { /* Cache errors cannot hide playable sources. */ }
    }
    return value;
  }

  async cursor(type: string, search: string, skip: number): Promise<{ page: number; offset: number } | null> {
    if (!this.cache) return null;
    try {
      const hit = await this.cache.match(this.cursorKey(type, search, skip));
      if (!hit) return null;
      const value = await boundedJson(hit) as { page?: number; offset?: number };
      if (Number.isSafeInteger(value.page) && value.page! > 0 && Number.isSafeInteger(value.offset) && value.offset! >= 0) {
        return { page: value.page!, offset: value.offset! };
      }
    } catch { /* A missing cursor can be reconstructed from upstream pages. */ }
    return null;
  }

  async saveCursor(type: string, search: string, skip: number, page: number, offset: number): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.put(this.cursorKey(type, search, skip), Response.json({ page, offset }, {
        headers: { "Cache-Control": "public, max-age=300" },
      }));
    } catch { /* Browsing remains correct without the cursor cache. */ }
  }

  private cursorKey(type: string, search: string, skip: number): Request {
    return new Request(`https://framextv-cache.invalid/cursors/v2/${type}/${skip}?search=${encodeURIComponent(search)}`);
  }

  async get<T extends ApiEnvelope>(
    path: string, params: Record<string, string>, ttl: number, timeoutMs = 12_000,
  ): Promise<T> {
    const query = new URLSearchParams(params);
    const cacheKey = new Request(`https://framextv-cache.invalid/${path === "/api/stream" ? "browser-v2" : "v1"}${path}?${query}`);
    if (this.cache) {
      try {
        const cached = await this.cache.match(cacheKey);
        if (cached) return await boundedJson(cached) as T;
      } catch { /* Cache is an optimization; upstream remains the source of truth. */ }
    }
    const signal = AbortSignal.timeout(timeoutMs);
    for (const origin of API_ORIGINS) {
      if (signal.aborted || this.requests >= 40) break;
      try {
        this.requests += 1;
        const response = await this.fetcher.call(globalThis, `${origin}${path}?${query}`, {
          headers: { ...FRAMEXTV_HEADERS }, signal, redirect: "manual",
        });
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 401 || response.status === 403) {
            throw new UpstreamError("Upstream denied access");
          }
          if (response.status === 429) throw new UpstreamError("Upstream rate limited");
          continue;
        }
        const raw = await boundedJson(response);
        const payload = path === "/api/stream" ? normalizeStreams(raw) : raw;
        if (!payload || typeof payload !== "object" || !("success" in payload) ||
          typeof payload.success !== "boolean") continue;
        // A provider reporting no sources is a real empty result, not a reason
        // to repeat an expensive extraction against all three backends.
        const cacheable = payload.success && (path !== "/api/stream" ||
          ("sources" in payload && Array.isArray(payload.sources) && payload.sources.length > 0));
        if (cacheable && this.cache && ttl > 0) {
          try {
            await this.cache.put(cacheKey, Response.json(payload, {
              headers: { "Cache-Control": `public, max-age=${ttl}` },
            }));
          } catch { /* A cache write must never break playback. */ }
        }
        return payload as T;
      } catch (error) {
        if (error instanceof UpstreamError && ["Upstream denied access", "Upstream rate limited"].includes(error.message)) throw error;
      }
    }
    console.warn(JSON.stringify({ event: "framex_upstream_unavailable", path }));
    throw new UpstreamError("FrameXTV is temporarily unavailable");
  }
}

export async function createClient(): Promise<FramexClient> {
  let cache: Cache | undefined;
  if (typeof caches !== "undefined") {
    try { cache = await caches.open("framextv-addon-v1"); } catch { /* Uncached mode works too. */ }
  }
  return new FramexClient(fetch, cache);
}

export function mediaUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value, API_ORIGINS[0]);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      !host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return undefined;
    return url.href;
  } catch { return undefined; }
}
