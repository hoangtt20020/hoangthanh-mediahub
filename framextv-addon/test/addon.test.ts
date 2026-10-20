import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { FramexClient, mediaUrl } from "../src/framex";
import { parseId } from "../src/identity";
import { catalog } from "../src/catalog";

afterEach(() => vi.restoreAllMocks());

function mockApi(handler: (url: URL) => unknown) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    return Response.json(url.hostname.startsWith("api.framextv.") ? handler(url) : {});
  });
}

describe("FrameXTV addon", () => {
  it("publishes independent identities for movie and series catalogs", async () => {
    const response = await app.request("/manifest.json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toMatchObject({ id: "com.hoangthanh.framextv", types: ["movie", "series"],
      idPrefixes: ["framex:"], resources: ["catalog", "meta", "stream", "subtitles"] });
  });

  it.each(["movie", "series"])("aggregates full %s pages and never stops at upstream's 20-item page", async (type) => {
    mockApi((url) => {
      const page = Number(url.searchParams.get("page"));
      return { success: true, results: Array.from({ length: Math.max(0, Math.min(20, 146 - (page - 1) * 20)) }, (_, index) => ({
        id: (page - 1) * 20 + index + 1, title: `Title ${(page - 1) * 20 + index + 1}`,
        type: type === "series" ? "tv" : "movie",
      })) };
    });
    const catalogId = type === "series" ? "framextv-series" : "framextv-movies";
    const pages: string[] = [];
    for (const skip of [0, 100, 200]) {
      const response = await app.request(`/catalog/${type}/${catalogId}/skip=${skip}.json`);
      expect(response.status).toBe(200);
      const payload = await response.json() as { metas: { id: string }[] };
      expect(payload.metas).toHaveLength(Math.min(100, Math.max(0, 146 - skip)));
      pages.push(...payload.metas.map((meta) => meta.id));
    }
    expect(pages).toHaveLength(146);
    expect(new Set(pages).size).toBe(146);
  });

  it("supports offsets not divisible by 20 and the query-string compatibility form", async () => {
    mockApi((url) => {
      const page = Number(url.searchParams.get("page"));
      return { success: true, results: Array.from({ length: 20 }, (_, index) => ({ id: (page - 1) * 20 + index + 1, title: "Movie", type: "movie" })) };
    });
    const response = await app.request("/catalog/movie/framextv-movies.json?skip=15");
    const payload = await response.json() as { metas: { id: string }[] };
    expect(payload.metas).toHaveLength(100);
    expect(payload.metas[0]?.id).toBe("framex:movie:16");
    expect(payload.metas[99]?.id).toBe("framex:movie:115");
  });

  it("fills 100-item pages when FrameXTV returns short non-final pages without losing films", async () => {
    const rows = Array.from({ length: 246 }, (_, index) => ({ id: index + 1, title: `Movie ${index + 1}`, type: "movie" }));
    const upstreamPages = [rows.slice(0, 19), rows.slice(19, 38)];
    for (let start = 38; start < rows.length; start += 20) upstreamPages.push(rows.slice(start, start + 20));
    mockApi((url) => {
      const page = Number(url.searchParams.get("page"));
      return { success: true, totalPages: upstreamPages.length, results: upstreamPages[page - 1] || [] };
    });
    const ids: string[] = [];
    for (const skip of [0, 100, 200, 300]) {
      const response = await app.request(`/catalog/movie/framextv-movies/skip=${skip}.json`);
      expect(response.status).toBe(200);
      const body = await response.json() as { metas: { id: string }[] };
      expect(body.metas).toHaveLength(Math.min(100, Math.max(0, rows.length - skip)));
      ids.push(...body.metas.map((meta) => meta.id));
    }
    expect(ids).toEqual(rows.map((row) => `framex:movie:${row.id}`));
  });

  it("decodes search characters once without treating & or + as separators", async () => {
    const spy = mockApi((url) => {
      expect(url.pathname).toBe("/api/search");
      expect(url.searchParams.get("q")).toBe("Phim Việt & 100% + / #");
      return { success: true, results: [] };
    });
    const response = await app.request(`/catalog/movie/framextv-movies/search=${encodeURIComponent("Phim Việt & 100% + / #")}&skip=0.json`);
    expect(response.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("resumes a cached catalog cursor without replaying the prefix or repeating films", async () => {
    const storage = new Map<string, Response>();
    const cache = {
      match: async (request: Request) => storage.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => { storage.set(request.url, response.clone()); },
    } as unknown as Cache;
    const rows = Array.from({ length: 246 }, (_, index) => ({ id: index + 1, title: `Movie ${index + 1}`, type: "movie" }));
    const pages = [rows.slice(0, 19), rows.slice(19, 38)];
    for (let i = 38; i < rows.length; i += 20) pages.push(rows.slice(i, i + 20));
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const page = Number(new URL(String(input)).searchParams.get("page"));
      return Response.json({ success: true, results: pages[page - 1] || [], totalPages: pages.length });
    });
    const first = await catalog(new FramexClient(fetcher, cache), "movie", 0, "");
    fetcher.mockClear();
    const next = await catalog(new FramexClient(fetcher, cache), "movie", 100, "");
    expect(first[99]?.id).toBe("framex:movie:100");
    expect(next[0]?.id).toBe("framex:movie:101");
    expect(next[99]?.id).toBe("framex:movie:200");
    expect(fetcher.mock.calls.every(([input]) => Number(new URL(String(input)).searchParams.get("page")) >= 7)).toBe(true);
  });

  it.each(["-1", "1.5", "100x", "9007199254740992"])("rejects invalid skip %s before contacting upstream", async (skip) => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect((await app.request(`/catalog/movie/framextv-movies/skip=${skip}.json`)).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects a TMDB/IMDb mix-up and mismatched resource types", async () => {
    expect(parseId("tt1234567")).toBeNull();
    expect(parseId("framex:movie:550:1:1")).toBeNull();
    expect((await app.request("/meta/movie/framex:series:550.json")).status).toBe(404);
    expect(await (await app.request("/stream/movie/tt1234567.json")).json()).toEqual({ streams: [] });
  });

  it("maps metadata without inventing an IMDb identity", async () => {
    mockApi(() => ({ success: true, id: "550", type: "movie", title: "Fight Club", year: "1999",
      overview: "Description", genres: ["Drama"], runtime: 139, cast: [{ name: "Edward Norton" }] }));
    const response = await app.request("/meta/movie/framex:movie:550.json");
    expect(await response.json()).toMatchObject({ meta: { id: "framex:movie:550", name: "Fight Club",
      releaseInfo: "1999", runtime: "139 min", cast: ["Edward Norton"] } });
  });

  it("lists every series season even when a season metadata request fails", async () => {
    mockApi((url) => url.pathname === "/api/details" ? {
      success: true, id: "1399", type: "tv", title: "Game of Thrones",
      seasons: [{ number: 0, episode_count: 300 }, { number: 1, episode_count: 2 }, { number: 2, episode_count: 2 }],
    } : url.searchParams.get("season") === "1" ? { success: true, episodes: [
      { number: 1, name: "Winter Is Coming", air_date: "2011-04-17" }, { number: 2, name: "The Kingsroad" },
    ] } : { success: false });
    const response = await app.request("/meta/series/framex:series:1399.json");
    const payload = await response.json() as { meta: { videos: { id: string; title: string; season: number }[] } };
    expect(payload.meta.videos).toHaveLength(4);
    expect(payload.meta.videos[0]).toMatchObject({ id: "framex:series:1399:1:1", title: "Winter Is Coming" });
    expect(payload.meta.videos[3]).toMatchObject({ id: "framex:series:1399:2:2", title: "Tập 2" });
  });

  it("returns native HTTPS streams and only the playback headers needed by the player", async () => {
    mockApi((url) => url.searchParams.get("provider") === "giant" ? { success: true,
      sources: [{ url: "https://cdn.example.com/index.m3u8", type: "hls", quality: "1080p", headers: {
        Referer: "https://framextv.xyz/", Authorization: "must-not-be-forwarded", Cookie: "must-not-be-forwarded",
      } }], subtitles: [{ url: "https://subs.example.com/vi.vtt", lang: "vi" }],
    } : { success: false, sources: [] });
    const response = await app.request("/stream/movie/framex:movie:550.json");
    const payload = await response.json() as { streams: { url: string; behaviorHints: unknown; subtitles: unknown[] }[] };
    expect(payload.streams).toHaveLength(1);
    expect(payload.streams[0]).toMatchObject({ url: "https://cdn.example.com/index.m3u8",
      behaviorHints: { notWebReady: true, proxyHeaders: { request: { Referer: "https://framextv.xyz/" } } },
      subtitles: [{ lang: "vie" }],
    });
    expect(JSON.stringify(payload)).not.toContain("must-not-be-forwarded");
  });

  it("preserves a working provider when the other provider is down", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (new URL(String(input)).searchParams.get("provider") === "giant") throw new Error("offline");
      return Response.json({ success: true, sources: [{ url: "https://cdn.example.com/movie.mp4", type: "mp4" }] });
    });
    const response = await app.request("/stream/movie/framex:movie:550.json");
    expect(await response.json()).toMatchObject({ streams: [{ name: "FrameXTV · titan", url: "https://cdn.example.com/movie.mp4" }] });
  });

  it.each([
    { path: "/stream/movie/framex:movie:157336.json", type: "movie", id: "157336", season: null, episode: null },
    { path: "/stream/series/framex:series:1399:2:3.json", type: "tv", id: "1399", season: "2", episode: "3" },
  ])("includes Valkyrie Auto and 4K without relabeling or losing episode parameters: $type", async (sample) => {
    const providers = new Set<string>();
    mockApi((url) => {
      const provider = url.searchParams.get("provider")!;
      providers.add(provider);
      if (provider !== "valkyrie") return { success: false, sources: [] };
      for (const key of ["type", "id", "season", "episode"] as const) expect(url.searchParams.get(key)).toBe(sample[key]);
      return { success: true, sources: [
        { url: "https://cdn.example.com/master.m3u8", type: "hls", quality: "Auto", server: "Valkyrie (Miami Master 4K)" },
        { url: "https://cdn.example.com/4k.m3u8", type: "hls", quality: "4K", server: "Valkyrie (Miami 4K)" },
        { url: "https://cdn.example.com/1080.m3u8", type: "hls", quality: "1080p", server: "Valkyrie (Miami 1080p)" },
      ], subtitles: [{ url: "https://subs.example.com/vi.vtt", lang: "vi" }] };
    });
    const response = await app.request(sample.path);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const payload = await response.json() as { streams: { title: string; name: string; behaviorHints: unknown }[] };
    expect(providers).toEqual(new Set(["giant", "titan", "valkyrie"]));
    expect(payload.streams).toHaveLength(3);
    expect(payload.streams.map((stream) => stream.title)).toEqual([
      "Valkyrie (Miami 4K)\n4K / Valkyrie", "Valkyrie (Miami 1080p)\n1080p / Valkyrie", "Valkyrie (Miami Master 4K)\nAuto / Valkyrie",
    ]);
    expect(payload.streams[0]).toMatchObject({ name: "FrameXTV · valkyrie", subtitles: [{ lang: "vie" }],
      behaviorHints: { notWebReady: true, bingeGroup: "framextv-valkyrie-4K" } });
  });

  it("keeps Giant and Titan sources if Valkyrie fails", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const provider = new URL(String(input)).searchParams.get("provider");
      if (provider === "valkyrie") throw new Error("offline");
      return Response.json({ success: true, sources: [{ url: `https://cdn.example.com/${provider}.mp4`, type: "mp4" }] });
    });
    const payload = await (await app.request("/stream/movie/framex:movie:550.json")).json() as { streams: { name: string }[] };
    expect(payload.streams.map((stream) => stream.name)).toEqual(["FrameXTV · giant", "FrameXTV · titan"]);
  });

  it.each([
    { path: "/stream/movie/framex:movie:969681.json", type: "movie", id: "969681", season: null, episode: null },
    { path: "/stream/series/framex:series:1399:2:3.json", type: "tv", id: "1399", season: "2", episode: "3" },
  ])("recovers selectable 2160p from the web source API when the backend returns no Valkyrie sources: $type", async (sample) => {
    const cities = new Set<string>();
    const backendProviders = new Set<string>();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname.startsWith("api.framextv.")) {
        backendProviders.add(url.searchParams.get("provider")!);
        return Response.json({ success: false, sources: [] });
      }
      if (url.pathname === "/seed") return Response.json({ seed: "ephemeral-test-seed" });
      if (url.hostname === "api.wecollege.net") {
        cities.add(url.pathname.split("/")[1]!);
        expect(url.searchParams.get("mediaType")).toBe(sample.type);
        expect(url.searchParams.get("tmdbId")).toBe(sample.id);
        expect(url.searchParams.get("seasonId")).toBe(sample.season);
        expect(url.searchParams.get("episodeId")).toBe(sample.episode);
        expect(init?.redirect).toBe("manual");
        return new Response("opaque-source-metadata");
      }
      expect(url.href).toBe("https://enc-dec.app/api/dec-videasy");
      expect(JSON.parse(String(init?.body))).toEqual({ text: "opaque-source-metadata", id: sample.id, seed: "ephemeral-test-seed" });
      return Response.json({ status: 200, result: { playlist: "https://cdn.example.com/master.m3u8", sources: [
        { url: "https://cdn.example.com/1080.m3u8", quality: "1080p" },
        { url: "https://cdn.example.com/2160.m3u8", quality: "2160p" },
      ], subtitles: [{ url: "https://subs.example.com/vi.vtt", lang: "vi" }] } });
    });
    const response = await app.request(sample.path);
    const payload = await response.json() as { streams: { name: string; title: string; url: string }[] };
    expect(response.status).toBe(200);
    expect(cities).toEqual(new Set(["miami", "boise"]));
    expect(backendProviders).toEqual(new Set(["giant", "titan"]));
    expect(payload.streams[0]?.title).toMatch(/\n4K \/ Valkyrie$/);
    expect(payload.streams.some((stream) => stream.title.endsWith("\nAuto / Valkyrie"))).toBe(true);
    expect(payload.streams.every((stream) => stream.name === "FrameXTV · valkyrie")).toBe(true);
    const proxy = new URL(payload.streams[0]!.url);
    expect(proxy.origin).toBe("https://frappe.hybrows.workers.dev");
    expect(proxy.searchParams.get("url")).toBe("https://cdn.example.com/2160.m3u8");
    expect(JSON.stringify(payload)).not.toContain("ephemeral-test-seed");
  });

  it("passes series season and episode without parsing them as movie IDs", async () => {
    mockApi((url) => {
      expect(url.searchParams.get("type")).toBe("tv");
      expect(url.searchParams.get("id")).toBe("1399");
      expect(url.searchParams.get("season")).toBe("2");
      expect(url.searchParams.get("episode")).toBe("3");
      return { success: false, sources: [] };
    });
    expect(await (await app.request("/stream/series/framex:series:1399:2:3.json")).json()).toEqual({ streams: [] });
  });

  it("does not cache a provider reporting no playable source", async () => {
    const put = vi.fn();
    const cache = { match: vi.fn(async () => undefined), put } as unknown as Cache;
    const fetcher = vi.fn(async () => Response.json({ success: false, sources: [] }));
    const client = new FramexClient(fetcher, cache);
    expect(await client.get("/api/stream", {}, 30)).toMatchObject({ success: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });

  it("fails over on server errors but does not evade a denied request", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("error", { status: 502 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    expect(await new FramexClient(fetcher).get("/api/details", {}, 0)).toMatchObject({ success: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const denied = vi.fn(async () => new Response("denied", { status: 403 }));
    await expect(new FramexClient(denied).get("/api/details", {}, 0)).rejects.toThrow("denied access");
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it("invokes the runtime fetch function with its global receiver", async () => {
    const fetcher = vi.fn(function (this: unknown, _input: RequestInfo | URL, init?: RequestInit) {
      if (this !== globalThis) throw new Error("Illegal invocation");
      expect(init?.redirect).toBe("manual");
      return Promise.resolve(Response.json({ success: true }));
    });
    await expect(new FramexClient(fetcher).get("/api/details", {}, 0)).resolves.toMatchObject({ success: true });
  });

  it("does not label a failed catalog as an empty end page", async () => {
    mockApi(() => ({ success: false, error: "upstream down" }));
    expect((await app.request("/catalog/movie/framextv-movies/skip=100.json")).status).toBe(503);
  });

  it("filters unsupported or local playback URL schemes", () => {
    for (const url of ["javascript:alert(1)", "http://cdn.example.com/a", "https://127.0.0.1/a", "https://localhost/a", "https://user:pass@host.example/a"]) {
      expect(mediaUrl(url)).toBeUndefined();
    }
    expect(mediaUrl("/api/proxy?url=x")).toBe("https://api.framextv.tech/api/proxy?url=x");
  });
});
