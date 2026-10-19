import { FramexClient, PROVIDERS, mediaUrl } from "./framex";
import { apiType, type Identity } from "./identity";
import type { ApiStreams, ApiSubtitle, Stream, Subtitle } from "./types";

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
    const payload = await client.get<ApiStreams>("/api/stream", params, 30, 22_000);
    if (!payload.success || !Array.isArray(payload.sources)) return { streams: [], subtitles: [] };
    const subs = subtitles(payload.subtitles, provider);
    const streams = payload.sources.flatMap((source): Stream[] => {
      const url = mediaUrl(source.url);
      if (!url) return [];
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries({ ...payload.headers, ...source.headers })) {
        if (/^(referer|origin|user-agent)$/i.test(key) && typeof value === "string" && !/[\r\n]/.test(value)) headers[key] = value;
      }
      return [{ url, name: `FrameXTV · ${provider}`, title: `${source.server || provider}\n${source.quality || "Auto"}`,
        subtitles: subs, behaviorHints: {
          notWebReady: source.type !== "mp4" || Object.keys(headers).length > 0,
          bingeGroup: `framextv-${provider}-${source.quality || "auto"}`,
          ...(Object.keys(headers).length ? { proxyHeaders: { request: headers } } : {}),
        } }];
    });
    return { streams, subtitles: subs };
  }));
  const seen = new Set<string>();
  const streams: Stream[] = [];
  const subs = new Map<string, Subtitle>();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const stream of result.value.streams) {
      if (!seen.has(stream.url)) { seen.add(stream.url); streams.push(stream); }
    }
    for (const sub of result.value.subtitles) subs.set(sub.url, sub);
  }
  return { streams, subtitles: [...subs.values()] };
}
