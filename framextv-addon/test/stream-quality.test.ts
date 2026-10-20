import { afterEach, describe, expect, it, vi } from "vitest";
import { FramexClient } from "../src/framex";
import { app } from "../src/index";

afterEach(() => vi.restoreAllMocks());
const browserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36";
async function streams(provider: string, fixture: unknown) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    return Response.json(url.hostname.startsWith("api.framextv.") && url.searchParams.get("provider") === provider ?
      fixture : { success: false, sources: [] });
  });
  const response = await app.request("/stream/movie/framex:movie:969681.json");
  expect(response.status).toBe(200);
  return (await response.json() as { streams: { url: string; title: string; name: string; behaviorHints: {
    notWebReady: boolean; proxyHeaders?: { request: Record<string, string> } } }[] }).streams;
}

describe("browser headers and quality extraction", () => {
  it("uses the requested PC browser headers on FrameXTV API requests and failover", async () => {
    let requests = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("User-Agent")).toBe(browserAgent);
      expect(headers.get("Referer")).toBe("https://framextv.cc/");
      expect(headers.get("Origin")).toBe("https://framextv.cc");
      expect(headers.get("Accept")).toContain("application/json");
      expect(headers.get("Accept-Language")).toContain("en-US");
      return ++requests === 1 ? new Response("unavailable", { status: 502 }) : Response.json({ success: true });
    });
    await expect(new FramexClient(fetcher).get("/api/details", {}, 0)).resolves.toMatchObject({ success: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("finds Titan 2160p inside data.sources before the 1080p fallback", async () => {
    const result = await streams("titan", { success: true, data: { sources: [
      { url: "https://cdn.example.com/1080.mp4", quality: "1080p" },
      { url: "https://cdn.example.com/2160.mp4", quality: "2160p" },
    ] } });
    expect(result.map((source) => source.url)).toEqual(["https://cdn.example.com/2160.mp4", "https://cdn.example.com/1080.mp4"]);
    expect(result[0]).toMatchObject({ title: "titan\n4K / Titan", behaviorHints: { notWebReady: false } });
  });

  it("extracts Titan 4K from nested quality maps without choosing the first 1080p link", async () => {
    const result = await streams("titan", { success: true, sources: [{ server: "Titan", variants: {
      "1080p": { file: "https://cdn.example.com/1080.mp4" },
      "4k": { file: "https://cdn.example.com/4k.mp4" },
    } }] });
    expect(result[0]).toMatchObject({ url: "https://cdn.example.com/4k.mp4", title: "Titan\n4K / Titan" });
  });

  it("accepts a top-level stream array without losing numeric quality or file fields", async () => {
    const result = await streams("titan", [{ file: "https://cdn.example.com/uhd.mp4", quality: 2160 }]);
    expect(result[0]).toMatchObject({ url: "https://cdn.example.com/uhd.mp4", title: "titan\n4K / Titan" });
  });

  it("retains 1080p fallback if a supplied 4K URL is invalid", async () => {
    const result = await streams("titan", { success: true, sources: [
      { url: "http://cdn.example.com/4k.mp4", quality: "4k", type: "mp4" },
      { url: "https://cdn.example.com/1080.mp4", quality: "1080p", type: "mp4" },
    ] });
    expect(result).toHaveLength(1);
    expect(result[0]?.title).toBe("titan\n1080p / Titan");
  });

  it("does not hide data.sources 4K behind an empty top-level sources array", async () => {
    const result = await streams("titan", { success: true, sources: [], data: {
      sources: [{ url: "https://cdn.example.com/4k.mp4", quality: "2160p" }],
    } });
    expect(result[0]?.title).toBe("titan\n4K / Titan");
  });

  it("keeps the higher-quality metadata when duplicate URLs are labeled 1080p and 4K", async () => {
    const result = await streams("titan", { success: true, sources: [
      { url: "https://cdn.example.com/adaptive.mp4", quality: "1080p" },
      { url: "https://cdn.example.com/adaptive.mp4", quality: "4K" },
    ] });
    expect(result).toHaveLength(1);
    expect(result[0]?.title).toBe("titan\n4K / Titan");
  });

  it.each([
    { quality: "4K / Auto", expected: "4K / Giant · Auto" },
    { quality: "2160p", expected: "4K / Giant" },
    { quality: "Auto", resolution: "3840x2160", expected: "4K / Giant · Auto" },
    { quality: "Auto", height: 2160, expected: "4K / Giant · Auto" },
    { quality: "1080p / Auto", expected: "1080p / Giant · Auto" },
    { quality: "Auto", expected: "Auto / Giant" },
  ])("uses Giant API metadata without inventing 4K: $expected", async ({ expected, ...metadata }) => {
    const result = await streams("giant", { success: true, sources: [{
      url: "https://cdn.example.com/master.m3u8", type: "hls", server: "Giant (English)", ...metadata,
    }] });
    expect(result[0]).toMatchObject({ title: `Giant (English)\n${expected}`, behaviorHints: { notWebReady: true } });
  });

  it("does not resurrect a failed response's stale 4K data", async () => {
    expect(await streams("titan", { success: false, data: { sources: [{ url: "https://cdn.example.com/4k.mp4", quality: "4K" }] } })).toEqual([]);
  });

  it("keeps the Stremio URL stream contract and never forwards API credentials", async () => {
    const result = await streams("titan", { success: true, headers: { Referer: "https://framextv.cc/", Authorization: "secret" },
      sources: [{ url: "https://cdn.example.com/movie.mp4", quality: "4k" }] });
    expect(result[0]).toMatchObject({ name: "FrameXTV · titan", url: "https://cdn.example.com/movie.mp4",
      title: "titan\n4K / Titan", description: "titan\n4K / Titan", behaviorHints: {
        notWebReady: true, proxyHeaders: { request: { Referer: "https://framextv.cc/" } },
      } });
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(JSON.stringify(result)).not.toContain(browserAgent);
  });

  it("does not rotate API origins or retry immediately after HTTP 429", async () => {
    const fetcher = vi.fn(async () => new Response("limited", { status: 429, headers: { "Retry-After": "60" } }));
    await expect(new FramexClient(fetcher).get("/api/stream", { provider: "titan" }, 0)).rejects.toThrow("rate limited");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
