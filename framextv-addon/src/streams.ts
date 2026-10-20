import { FramexClient, PROVIDERS, mediaUrl } from "./framex";
import { apiType, type Identity } from "./identity";
import type { ApiStreams, ApiSubtitle, Stream, Subtitle } from "./types";
import { webValkyrie } from "./valkyrie";
import { qualityRank } from "./source-quality";

function subtitles(items: ApiSubtitle[] = [], provider: string): Subtitle[] {
  const languages: Record<string, string> = { en: "eng", vi: "vie", es: "spa", fr: "fra", de: "deu",
    pt: "por", "pt-br": "por", ja: "jpn", ko: "kor", zh: "zho", hi: "hin", th: "tha", ru: "rus", ar: "ara" };
  const seen = new Set<string>();
  return items.flatMap((item, index): Subtitle[] => {
    const url = mediaUrl(item.url);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    const raw = (item.lang || item.language || "und").toLowerCase();
    return [{ id: `${provider}-${index}`, url, lang: languages[raw] ?? (/^[a-z]{3}$/.test(raw) ? raw : "und") }];
  });
}

export async function streamResults(client: FramexClient, identity: Identity): Promise<{ streams: Stream[]; subtitles: Subtitle[] }> {
  if (identity.type === "series" && identity.episode === undefined) return { streams: [], subtitles: [] };
  const results = await Promise.allSettled(PROVIDERS.map(async (provider) => {
    const params: Record<string, string> = { id: identity.tmdb, type: apiType(identity.type), provider };
    if (identity.season !== undefined) params.season = String(identity.season);
    if (identity.episode !== undefined) params.episode = String(identity.episode);
    // Do not run two extractors for the same provider concurrently: both can
    // request the same short-lived seed and exhaust the upstream rate limit.
    const web = provider === "valkyrie" ? await webValkyrie(client, identity) : undefined;
    // Retrying the backend extractor after seed 429 would hit the same blocked
    // provider again. Return the independently collected Titan/Giant sources.
    const attempts = await Promise.allSettled([
      web && ((web.success && web.sources.length > 0) || web.error) ? Promise.resolve(web) :
        client.get<ApiStreams>("/api/stream", params, 30, 22_000),
    ]);
    const payloads = attempts.flatMap((attempt) => attempt.status === "fulfilled" && attempt.value.success &&
      Array.isArray(attempt.value.sources) ? [attempt.value] : []);
    const payload: ApiStreams = { success: payloads.length > 0,
      sources: payloads.flatMap((value) => value.sources.map((source) => ({ ...source,
        headers: { ...value.headers, ...source.headers } }))),
      subtitles: payloads.flatMap((value) => value.subtitles ?? []),
    };
    console.log(JSON.stringify({ event: "framex_provider_result", provider, channel: "combined", sources: payload.sources.length }));
    if (!payload.success || !Array.isArray(payload.sources)) return { streams: [], subtitles: [] };
    const subs = subtitles(payload.subtitles, provider);
    const streams = payload.sources.flatMap((source): Stream[] => {
      const url = mediaUrl(source.url);
      if (!url) return [];
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries({ ...payload.headers, ...source.headers })) {
        if (/^(referer|origin|user-agent)$/i.test(key) && typeof value === "string" && !/[\r\n]/.test(value)) headers[key] = value;
      }
      const rawQuality = source.quality || "Auto";
      const rank = qualityRank(rawQuality);
      const quality = rank === 2160 ? "4K" : rank > 0 ? `${rank}p` : rawQuality;
      const providerName = provider[0]!.toUpperCase() + provider.slice(1);
      const description = `${source.server || provider}\n${quality} / ${providerName}${rank > 0 && /\bauto\b/i.test(rawQuality) ? " · Auto" : ""}`;
      return [{ url, name: `FrameXTV · ${provider}`, title: description, description,
        subtitles: subs, behaviorHints: {
          notWebReady: source.type !== "mp4" || Object.keys(headers).length > 0,
          bingeGroup: `framextv-${provider}-${source.quality || "auto"}`,
          ...(Object.keys(headers).length ? { proxyHeaders: { request: headers } } : {}),
        } }];
    });
    return { streams, subtitles: subs };
  }));
  const byUrl = new Map<string, Stream>();
  const subs = new Map<string, Subtitle>();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const stream of result.value.streams) {
      const previous = byUrl.get(stream.url);
      if (!previous || qualityRank(stream.title.split("\n").at(-1) || "") > qualityRank(previous.title.split("\n").at(-1) || "")) {
        byUrl.set(stream.url, stream);
      }
    }
    for (const sub of result.value.subtitles) subs.set(sub.url, sub);
  }
  const streams = [...byUrl.values()].sort((left, right) => qualityRank(right.title.split("\n").at(-1) || "") - qualityRank(left.title.split("\n").at(-1) || ""));
  return { streams, subtitles: [...subs.values()] };
}
