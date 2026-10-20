import { describe, expect, it, vi } from "vitest";
import { FramexClient } from "../src/framex";
import { webValkyrie } from "../src/valkyrie";

describe("Valkyrie web adapter", () => {
  it("keeps a working city when the other city fails and never follows denied redirects", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(init?.redirect).toBe("manual");
      if (url.pathname === "/seed") return Response.json({ seed: "temporary-seed" });
      if (url.pathname === "/miami/sources") return new Response("", { status: 403 });
      if (url.pathname === "/boise/sources") return new Response("metadata");
      return Response.json({ status: 200, result: { sources: [
        { file: "https://cdn.example.com/4k.m3u8", quality: "2160p" },
        { url: "https://localhost/private", quality: "2160p" },
      ] } });
    });
    const result = await webValkyrie(new FramexClient(fetcher), { type: "movie", tmdb: "969681" });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ quality: "2160p", server: "Valkyrie (Boise)" });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("caches only successful normalized source data, never the seed or raw metadata", async () => {
    const values = new Map<string, Response>();
    const cache = { match: async (key: Request) => values.get(key.url)?.clone(),
      put: async (key: Request, value: Response) => { values.set(key.url, value.clone()); } } as unknown as Cache;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/seed") return Response.json({ seed: "temporary-secret-seed" });
      if (url.hostname === "api.wecollege.net") return new Response("raw-metadata");
      return Response.json({ status: 200, result: { sources: [{ url: "https://cdn.example.com/4k.m3u8", quality: "2160p" }] } });
    });
    const identity = { type: "movie" as const, tmdb: "969681" };
    await webValkyrie(new FramexClient(fetcher, cache), identity);
    fetcher.mockClear();
    const result = await webValkyrie(new FramexClient(fetcher, cache), identity);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    for (const [key, value] of values) {
      const text = await value.clone().text();
      expect(key + text).not.toContain("temporary-secret-seed");
      expect(text).not.toContain("raw-metadata");
      expect(value.headers.get("cache-control")).toBe("public, max-age=30");
    }
  });

  it("does not cache failures or retry a denied seed request", async () => {
    const put = vi.fn();
    const cache = { match: async () => undefined, put } as unknown as Cache;
    const fetcher = vi.fn(async () => new Response("denied", { status: 403 }));
    const result = await webValkyrie(new FramexClient(fetcher, cache), { type: "movie", tmdb: "969681" });
    expect(result.sources).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });

  it("rejects oversized metadata, foreign origins, and redirects without exposing their bodies", async () => {
    const fetcher = vi.fn(async () => new Response("x".repeat(2 * 1024 * 1024 + 1)));
    const client = new FramexClient(fetcher);
    await expect(client.webMetadata("https://other.example/data", {})).rejects.toThrow("unavailable");
    expect(fetcher).not.toHaveBeenCalled();
    await expect(client.webMetadata("https://api.wecollege.net/seed", {}, true)).rejects.toThrow("JSON limit");
    const redirect = vi.fn(async () => new Response("", { status: 302, headers: { Location: "https://other.example/data" } }));
    await expect(new FramexClient(redirect).webMetadata("https://api.wecollege.net/seed", {})).rejects.toThrow("302");
    expect(redirect).toHaveBeenCalledTimes(1);
  });
});
