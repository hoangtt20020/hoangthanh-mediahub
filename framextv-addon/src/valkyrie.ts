import { FramexClient, mediaUrl } from "./framex";
import { apiType, type Identity } from "./identity";
import type { ApiSource, ApiStreams, ApiSubtitle } from "./types";
import { FRAMEXTV_HEADERS, MetadataHttpError } from "./http";
import { seedWithRetry } from "./seed-retry";

const REFERER = "https://player.videasy.to/";
const ORIGIN = "https://player.videasy.to";
const empty = (): ApiStreams => ({ success: false, sources: [], subtitles: [] });
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// Match the web player's existing media proxy. Our Worker never proxies video.
function playbackUrl(value: unknown): string | undefined {
  const url = mediaUrl(value);
  if (!url) return undefined;
  const parsed = new URL(url);
  if (["frappe.hybrows.workers.dev", "crap.hybrows.workers.dev"].includes(parsed.hostname) ||
    parsed.pathname === "/api/proxy") return url;
  return `https://frappe.hybrows.workers.dev/?${new URLSearchParams({ url, ref: REFERER, referer: REFERER, origin: ORIGIN })}`;
}

export async function webValkyrie(client: FramexClient, identity: Identity): Promise<ApiStreams> {
  const params: Record<string, string> = { id: identity.tmdb, type: apiType(identity.type) };
  if (identity.season !== undefined) params.season = String(identity.season);
  if (identity.episode !== undefined) params.episode = String(identity.episode);
  return client.webStreams(params, async () => {
    const signal = AbortSignal.timeout(18_000);
    const headers = { Accept: "*/*", Origin: ORIGIN, Referer: REFERER,
      "User-Agent": FRAMEXTV_HEADERS["User-Agent"], "Accept-Language": FRAMEXTV_HEADERS["Accept-Language"] };
    try {
      const seedData = object(await seedWithRetry(client, identity.tmdb, headers, signal));
      if (typeof seedData.seed !== "string" || !seedData.seed || seedData.seed.length > 4096) {
        client.diagnostics.push({ stage: "seed", reason: "invalid_seed_response" });
        return empty();
      }
      const seed = seedData.seed;
      async function city(name: string): Promise<ApiStreams> {
        const query = new URLSearchParams({ mediaType: apiType(identity.type), tmdbId: identity.tmdb, enc: "2", seed });
        if (identity.season !== undefined) query.set("seasonId", String(identity.season));
        if (identity.episode !== undefined) query.set("episodeId", String(identity.episode));
        const text = await client.webMetadata(`https://api.wecollege.net/${name}/sources?${query}`, { headers, signal }, true);
        if (typeof text !== "string" || !text) return empty();
        // Public metadata response conversion used by the web player; not video/DRM decryption.
        const decoded = object(await client.webMetadata("https://enc-dec.app/api/dec-videasy", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, id: identity.tmdb, seed }), signal,
        }));
        if (decoded.status !== 200) {
          client.diagnostics.push({ stage: `decode_${name}`, reason: "invalid_metadata_response" });
          return empty();
        }
        const result = object(decoded.result);
        const sources: ApiSource[] = [];
        const server = `Valkyrie (${name[0]!.toUpperCase()}${name.slice(1)})`;
        const playlist = playbackUrl(result.playlist);
        if (playlist) sources.push({ url: playlist, quality: "Auto", type: "hls", server: `${server} Master` });
        if (Array.isArray(result.sources)) for (const item of result.sources) {
          const source = object(item);
          const raw = mediaUrl(source.url ?? source.file);
          const url = playbackUrl(raw);
          if (!raw || !url) continue;
          sources.push({ url, quality: typeof source.quality === "string" ? source.quality : "Auto",
            type: new URL(raw).pathname.toLowerCase().endsWith(".mp4") ? "mp4" : "hls", server });
        }
        const subtitles: ApiSubtitle[] = [];
        if (Array.isArray(result.subtitles)) for (const item of result.subtitles) {
          const sub = object(item);
          const url = mediaUrl(sub.url);
          if (url) subtitles.push({ url, lang: typeof sub.lang === "string" ? sub.lang :
            typeof sub.language === "string" ? sub.language : "und" });
        }
        return { success: sources.length > 0, sources, subtitles };
      }
      async function cities(names: string[]): Promise<ApiStreams> {
        const results = await Promise.allSettled(names.map(city));
        const payloads = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
        const sources = payloads.flatMap((payload) => payload.sources);
        const limited = results.some((result) => result.status === "rejected" &&
          result.reason instanceof MetadataHttpError && result.reason.status === 429);
        return { success: sources.length > 0, sources, subtitles: payloads.flatMap((payload) => payload.subtitles ?? []),
          ...(!sources.length && limited ? { error: "valkyrie_rate_limited" } : {}) };
      }
      let payload = await cities(["miami", "boise"]);
      if (!payload.sources.length && !payload.error && !signal.aborted) payload = await cities(["atlanta", "phoenix"]);
      console.log(JSON.stringify({ event: "framex_provider_result", provider: "valkyrie", channel: "web", sources: payload.sources.length }));
      return payload;
    } catch (error) {
      client.diagnostics.push({ stage: "web_valkyrie", reason: error instanceof Error ? error.name : "unknown" });
      console.warn(JSON.stringify({ event: "framex_provider_unavailable", provider: "valkyrie", channel: "web" }));
      return { ...empty(), error: error instanceof MetadataHttpError && error.status === 429 ?
        "valkyrie_rate_limited" : "valkyrie_unavailable" };
    }
  });
}
