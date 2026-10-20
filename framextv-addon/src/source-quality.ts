import type { ApiSource, ApiStreams, ApiSubtitle } from "./types";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function label(value: unknown): string {
  if (typeof value === "number" && Number.isInteger(value) && value >= 144 && value <= 8640) return `${value}p`;
  if (typeof value !== "string") return "";
  const text = value.replace(/[\r\n]/g, " ").trim().slice(0, 100);
  const dimensions = text.match(/^\d{3,5}\s*[x×]\s*(\d{3,4})$/i);
  if (dimensions) return `${dimensions[1]}p`;
  if (/^\d{3,4}$/.test(text)) return `${text}p`;
  return text.replace(/\b4k\b/gi, "4K");
}
export function qualityRank(quality: string): number {
  if (/\b(?:4k|uhd)\b/i.test(quality)) return 2160;
  if (/\b2k\b/i.test(quality)) return 1440;
  const match = quality.match(/\b(\d{3,4})p?\b/i);
  return match ? Number(match[1]) : 0;
}
function quality(source: Record<string, unknown>, fallback: string): string {
  const raw = label(source.quality) || label(source.label);
  const resolution = label(source.resolution) || label(source.height);
  const chosen = qualityRank(resolution) > qualityRank(raw) ? resolution : raw || resolution || fallback;
  return chosen !== raw && /\bauto\b/i.test(raw) && qualityRank(chosen) ? `${chosen} / Auto` : chosen;
}
function headers(value: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(object(value)).filter(([key, item]) =>
    /^(referer|origin|user-agent)$/i.test(key) && typeof item === "string" && !/[\r\n]/.test(item))) as Record<string, string>;
}

// Explicit source containers only: never recursively harvest unrelated links
// (posters, trailers, diagnostics). Bounds protect the Worker's CPU budget.
export function normalizeStreams(value: unknown): ApiStreams | null {
  const root = object(value);
  const data = object(root.data);
  if (root.success === false || data.success === false) return { success: false, sources: [], subtitles: [] };
  const containers = Array.isArray(value) ? [value] : [root.sources, root.streams, data.sources, data.streams,
    Array.isArray(root.data) || typeof data.url === "string" || typeof data.file === "string" ? root.data : undefined];
  if (!containers.some((container) => Array.isArray(container) || Object.keys(object(container)).length)) {
    return root.success === true ? { success: true, sources: [], subtitles: [] } : null;
  }
  const sources: ApiSource[] = [];
  let visited = 0;
  function visit(item: unknown, inherited: Partial<ApiSource>, depth: number): void {
    if (depth > 5 || ++visited > 512) return;
    if (Array.isArray(item)) { for (const child of item) visit(child, inherited, depth + 1); return; }
    if (typeof item === "string") { sources.push({ ...inherited, url: item }); return; }
    const source = object(item);
    if (source.success === false) return;
    const resolved: Partial<ApiSource> = {
      quality: quality(source, inherited.quality || "Auto"),
      server: typeof source.server === "string" ? source.server : inherited.server,
      type: typeof source.type === "string" ? source.type : inherited.type,
      headers: { ...inherited.headers, ...headers(source.headers) },
    };
    const url = source.url ?? source.file ?? source.src;
    if (typeof url === "string") {
      let type = resolved.type;
      try {
        const path = new URL(url, "https://api.framextv.tech").pathname.toLowerCase();
        if (path.endsWith(".mp4")) type = "mp4";
        else if (path.endsWith(".m3u8")) type = "hls";
      } catch { /* The route rejects invalid playback URLs. */ }
      sources.push({ ...resolved, type, url });
    }
    for (const key of ["variants", "qualities", "files", "sources", "streams"]) {
      const children = source[key];
      if (Array.isArray(children)) visit(children, resolved, depth + 1);
      else for (const [name, child] of Object.entries(object(children))) {
        visit(child, { ...resolved, quality: qualityRank(name) ? label(name) : resolved.quality }, depth + 1);
      }
    }
    // A quality-keyed map can itself be the top-level sources container.
    if (!url) for (const [name, child] of Object.entries(source)) {
      if (qualityRank(name)) visit(child, { ...resolved, quality: label(name) }, depth + 1);
    }
  }
  for (const container of containers) if (container !== undefined) {
    visit(container, { quality: quality(data, quality(root, "Auto")), headers: {
      ...headers(root.headers), ...headers(data.headers),
    } }, 0);
  }
  const rawSubtitles = root.subtitles ?? data.subtitles;
  const subtitles: ApiSubtitle[] = Array.isArray(rawSubtitles) ? rawSubtitles.flatMap((item) => {
    const sub = object(item);
    return typeof sub.url === "string" ? [{ url: sub.url,
      lang: typeof sub.lang === "string" ? sub.lang : typeof sub.language === "string" ? sub.language : "und" }] : [];
  }) : [];
  return { success: true, sources, subtitles };
}
