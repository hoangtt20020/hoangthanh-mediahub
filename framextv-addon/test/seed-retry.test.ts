import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { FramexClient } from "../src/framex";
import { webValkyrie } from "../src/valkyrie";
import { seedWithRetry, retryAfterMs } from "../src/seed-retry";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
function successfulMetadata(input: RequestInfo | URL): Response {
  const url = new URL(String(input));
  return url.hostname === "enc-dec.app" ? Response.json({ status: 200, result: {
    sources: [{ url: "https://cdn.example.com/4k.m3u8", quality: "2160p" }],
  } }) : new Response("opaque-metadata");
}

describe("Valkyrie seed backoff and 1080p fallback", () => {
  it.each([
    { value: null, expected: null }, { value: "not-a-date", expected: null },
    { value: "0", expected: 0 }, { value: "3", expected: 3000 },
    { value: "Tue, 20 Oct 2026 00:00:02 GMT", expected: 2000 },
    { value: "Mon, 19 Oct 2026 00:00:00 GMT", expected: 0 },
  ])("parses Retry-After safely: $value", ({ value, expected }) => {
    expect(retryAfterMs(value, Date.parse("2026-10-20T00:00:00Z"))).toBe(expected);
  });

  it("cancels a pending backoff and never starts another seed request", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => new Response("limited", { status: 429 }));
    const controller = new AbortController();
    const pending = seedWithRetry(new FramexClient(fetcher), "969681", {}, controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(100);
    controller.abort(new DOMException("Cancelled", "AbortError"));
    await rejected;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops retrying within the seed budget when HTTP requests themselves are slow", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    const started = Date.now();
    const fetcher = vi.fn(async () => {
      calls.push(Date.now() - started);
      await new Promise((resolve) => setTimeout(resolve, 3500));
      return new Response("limited", { status: 429 });
    });
    const client = new FramexClient(fetcher);
    const pending = seedWithRetry(client, "969681", {}, new AbortController().signal);
    const rejected = expect(pending).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(8000);
    await rejected;
    expect(calls).toEqual([0, 4000]);
    expect(client.diagnostics).toContainEqual({ stage: "seed_retry", attempt: 2, reason: "retry_after_exceeds_budget" });
  });

  it.each([401, 403, 500])("does not retry non-429 seed HTTP %s responses", async (status) => {
    const fetcher = vi.fn(async () => new Response("unavailable", { status }));
    await expect(seedWithRetry(new FramexClient(fetcher), "969681", {}, new AbortController().signal)).rejects.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["1", "http-date"])("recovers after a 429 and respects Retry-After %s", async (retry) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-20T00:00:00Z"));
    const started = Date.now();
    const attempts: number[] = [];
    const wait = retry === "1" ? 1000 : 2000;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).pathname !== "/seed") return successfulMetadata(input);
      attempts.push(Date.now() - started);
      return attempts.length === 1 ? new Response("limited", { status: 429, headers: {
        "Retry-After": retry === "1" ? "1" : new Date(started + wait).toUTCString(),
      } }) : Response.json({ seed: "temporary-seed" });
    });
    const pending = webValkyrie(new FramexClient(fetcher), { type: "movie", tmdb: "969681" });
    await vi.advanceTimersByTimeAsync(wait);
    expect((await pending).success).toBe(true);
    expect(attempts).toEqual([0, wait]);
  });

  it.each([null, "invalid"])("uses 500ms / 1000ms exponential backoff when Retry-After is %s", async (retry) => {
    vi.useFakeTimers();
    const started = Date.now();
    const attempts: number[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).pathname !== "/seed") return successfulMetadata(input);
      attempts.push(Date.now() - started);
      return attempts.length < 3 ? new Response("limited", { status: 429,
        headers: retry ? { "Retry-After": retry } : {} }) : Response.json({ seed: "temporary-seed" });
    });
    const pending = webValkyrie(new FramexClient(fetcher), { type: "movie", tmdb: "969681" });
    await vi.advanceTimersByTimeAsync(1500);
    expect((await pending).success).toBe(true);
    expect(attempts).toEqual([0, 500, 1500]);
  });

  it.each([null, "60"])("returns honest Titan/Giant streams when seed remains rate limited (%s)", async (retry) => {
    vi.useFakeTimers();
    let seeds = 0;
    let backendValkyrie = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/seed") {
        seeds++;
        return new Response("limited", { status: 429, headers: retry ? { "Retry-After": retry } : {} });
      }
      const provider = url.searchParams.get("provider");
      if (provider === "valkyrie") backendValkyrie++;
      return Response.json(provider === "giant" || provider === "titan" ? { success: true,
        sources: [{ url: `https://cdn.example.com/${provider}.mp4`, quality: "1080p", type: "mp4" }],
      } : { success: false, sources: [] });
    });
    const pending = app.request("/stream/movie/framex:movie:969681.json?diagnostics=1");
    await vi.advanceTimersByTimeAsync(1500);
    const response = await pending;
    expect(response.status).toBe(200);
    const payload = await response.json() as { streams: { title: string; description: string }[] };
    expect(seeds).toBe(retry ? 1 : 3);
    expect(backendValkyrie).toBe(0);
    expect(payload.streams).toHaveLength(2);
    expect(payload.streams.map((stream) => stream.title.split("\n").at(-1))).toEqual(["1080p / Giant", "1080p / Titan"]);
    expect(payload.streams.every((stream) => stream.description === stream.title && !stream.title.includes("4K"))).toBe(true);
  });

  it("does not label a 1080p Valkyrie source as 4K", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      return Response.json(url.searchParams.get("provider") === "valkyrie" ? { success: true,
        sources: [{ url: "https://cdn.example.com/1080.mp4", quality: "1080p", type: "mp4" }],
      } : { success: false, sources: [] });
    });
    const payload = await (await app.request("/stream/movie/framex:movie:969681.json")).json() as { streams: { title: string }[] };
    expect(payload.streams[0]?.title.split("\n").at(-1)).toBe("1080p / Valkyrie");
  });
});
