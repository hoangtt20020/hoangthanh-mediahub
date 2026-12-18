import { beforeEach, describe, expect, it, vi } from "vitest";
import { app as worker, ViewerRegistry } from "../src/index";
const token = "a".repeat(72);
const app = {
  request(path: string, init: RequestInit | undefined, env: Bindings) {
    const url = new URL(path, "http://localhost");
    if (/^\/(manifest\.json|catalog\/|meta\/|stream\/|proxy\/)/.test(url.pathname))
      url.pathname = "/v/" + token + url.pathname;
    return worker.request(url.href,init,env);
  },
};
import { looksLikeEpisodeFileName, parseEpisodeFileName, parseMovieFileName } from "../src/services/tmdb";
import { configuredDriveFolderIds, listDriveVideosFromRoots, tokenNeedsRefresh } from "../src/services/gdrive";
import type { AccessTokenRecord, Bindings, MovieRecord, SeriesFilesRecord, SeriesMetaRecord } from "../src/lib/types";

class MemoryKv {
  readonly values = new Map<string, string>();

  async get<T>(key: string, type?: string): Promise<T | string | null> {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? (JSON.parse(value) as T) : value;
  }

  async put(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}

const movie: MovieRecord = {
  imdbId: "tt1234567",
  driveFileId: "drive-file-secret",
  title: "Phim Thu Nghiem",
  year: 2025,
  poster: "https://image.tmdb.org/t/p/w500/poster.jpg",
  background: "https://image.tmdb.org/t/p/w1280/backdrop.jpg",
  overview: "Mo ta",
  fileSize: 4096,
  mimeType: "video/x-matroska",
  modifiedTime: "2026-09-01T00:00:00.000Z",
};

const series: SeriesMetaRecord = {
  imdbId: "tt0088509",
  title: "Dragon Ball",
  year: 1986,
  poster: "https://image.tmdb.org/t/p/w500/dragon.jpg",
  background: "https://image.tmdb.org/t/p/w1280/dragon-bg.jpg",
  overview: "Goku tìm kiếm bảy viên ngọc rồng.",
  videos: [{ id: "tt0088509:1:127", title: "Tập 127", season: 1, episode: 127 }],
};

const seriesFiles: SeriesFilesRecord = {
  imdbId: "tt0088509",
  episodes: {
    "1:127": {
      driveFileId: "dragon-episode-secret",
      title: "Tập 127",
      season: 1,
      episode: 127,
      fileSize: 2048,
      mimeType: "video/x-matroska",
      modifiedTime: "2026-09-01T00:00:00.000Z",
    },
  },
};

function makeEnv(kv: MemoryKv): Bindings {
  return {
    MEDIAHUB_KV: kv as unknown as KVNamespace,
    VIEWERS: { idFromName: () => "library", get: () => ({fetch: () => new Response(null, {status:204})}) } as unknown as DurableObjectNamespace,
    TMDB_API_KEY: "test",
    GDRIVE_SA_CLIENT_EMAIL: "test@example.com",
    GDRIVE_SA_PRIVATE_KEY: "test",
    GDRIVE_FOLDER_ID: "folder",
    REINDEX_SECRET: "secret",
  };
}

describe("HoangThanh MediaHub", () => {
  let kv: MemoryKv;
  let env: Bindings;

  beforeEach(() => {
    kv = new MemoryKv();
    env = makeEnv(kv);
    kv.values.set("movie:tt1234567", JSON.stringify(movie));
    kv.values.set(
      "catalog:index",
      JSON.stringify([{ imdbId: movie.imdbId, title: movie.title, poster: movie.poster, year: movie.year }]),
    );
    kv.values.set("catalog:series:index", JSON.stringify([{ imdbId: series.imdbId, title: series.title, poster: series.poster, year: series.year }]));
    kv.values.set("series:tt0088509:meta", JSON.stringify(series));
    kv.values.set("series:tt0088509:files", JSON.stringify(seriesFiles));
    const token: AccessTokenRecord = {
      accessToken: "never-exposed-token",
      obtainedAt: Date.now(),
      expiresAt: Date.now() + 3_600_000,
    };
    kv.values.set("gdrive:access_token", JSON.stringify(token));
  });

  it("combines and deduplicates configured Drive roots", () => {
    expect(configuredDriveFolderIds("primary", "secondary, primary\nthird")).toEqual([
      "primary",
      "secondary",
      "third",
    ]);
  });

  it("keeps scanning other Drive roots when one root is not accessible", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      const query = url.searchParams.get("q") ?? "";
      if (query.includes("'primary' in parents")) {
        return Response.json({
          files: [{
            id: "movie-file",
            name: "tt1234567 - Phim Thu Nghiem (2025).mkv",
            mimeType: "video/x-matroska",
            size: "4096",
            modifiedTime: "2026-09-01T00:00:00.000Z",
          }],
        });
      }
      return Response.json({ error: { message: "File not found" } }, { status: 404 });
    });

    const result = await listDriveVideosFromRoots(["primary", "shared"], "token");

    expect(result.files.map((file) => file.id)).toEqual(["movie-file"]);
    expect(result.requestCount).toBe(2);
    expect(result.failedRoots).toEqual([
      { folderId: "shared", error: "Google Drive list failed (404): File not found" },
    ]);
    fetchMock.mockRestore();
  });

  it("preserves the existing catalog while a configured Drive root is inaccessible", async () => {
    env.GDRIVE_FOLDER_IDS = "shared";
    kv.values.set("drive:index", JSON.stringify({
      [movie.driveFileId]: {
        modifiedTime: movie.modifiedTime,
        imdbId: movie.imdbId,
        parserVersion: 3,
        fileName: "tt1234567 - Phim Thu Nghiem (2025).mkv",
        mediaType: "movie",
      },
    }));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ error: { message: "File not found" } }, { status: 404 }),
    );

    const response = await app.request("/reindex", {
      method: "POST",
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    const result = await response.json();

    expect(response.status).toBe(202);
    expect(result).toMatchObject({ complete: false, removed: 0, rootsConfigured: 2, rootsFailed: 2 });
    expect(await kv.get(`movie:${movie.imdbId}`, "json")).toMatchObject({ imdbId: movie.imdbId });
    expect(await kv.get("catalog:index", "json")).toEqual([
      { imdbId: movie.imdbId, title: movie.title, poster: movie.poster, year: movie.year },
    ]);
    fetchMock.mockRestore();
  });

  it("ranks only rated library movies before applying skip", async () => {
    const entries = [7.2, null, 8.9, 8].map((rating, index) => ({
      imdbId: `tt123456${index}`, title: `Film ${index}`, year: 2025, poster: null,
      imdbRating: rating?.toString(), description: "Tóm tắt", genres: ["Gia đình"], runtime: "102 min",
    }));
    kv.values.set("catalog:index", JSON.stringify(entries));
    const result = await app.request("/catalog/movie/mediahub-imdb/skip=1.json", undefined, env);
    const { metas } = await result.json<{ metas: { imdbRating: string }[] }>();
    expect(metas.map((m: { imdbRating: string }) => m.imdbRating)).toEqual(["8", "7.2"]);
    expect(metas[0]).toMatchObject({ description: "Tóm tắt", genres: ["Gia đình"], runtime: "102 min" });
  });

  it("returns the required Stremio manifest", async () => {
    const response = await app.request("/manifest.json", undefined, env);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      id: "com.hoangthanh.mediahub",
      resources: ["catalog", "meta", "stream"],
      types: ["movie", "series"],
      idPrefixes: ["tt"],
    });
  });

  it("revokes previously issued playback and catalog URLs without affecting another viewer", async () => {
    const rows = new Map();
    const storage = {get:rows.get.bind(rows),put:rows.set.bind(rows),delete:rows.delete.bind(rows),list:()=>rows};
    const registry = new ViewerRegistry({storage} as unknown as DurableObjectState);
    env.VIEWERS = {idFromName:()=>"library",get:()=>({fetch:(url:string,init:RequestInit)=>registry.fetch(new Request(url,init))})} as unknown as DurableObjectNamespace;
    const headers = {Authorization:"Bearer secret","Content-Type":"application/json"};
    const issue = async (name:string) => {
      const response = await worker.request("/admin/viewers",{method:"POST",headers,body:JSON.stringify({name})},env);
      expect(response.status).toBe(201);
      const {id,url} = await response.json<{id:string;url:string}>();
      return {id,base:url.replace("/manifest.json","")};
    };
    const a = await issue("TV A"), b = await issue("TV B");
    const catalog = "/catalog/movie/hoangthanh-mediahub.json";
    const stream = "/stream/movie/tt1234567.json";
    const playback = (await (await worker.request(a.base+stream,{},env)).json<{streams:{url:string}[]}>()).streams[0]!.url;
    expect((await worker.request(a.base+catalog,{},env)).status).toBe(200);
    expect((await worker.request("/admin/viewers/"+a.id,{method:"DELETE",headers},env)).status).toBe(204);
    for (const url of [a.base+catalog,a.base+stream,a.base+"/manifest.json",playback]) {
      expect((await worker.request(url,{headers:{Range:"bytes=0-15"}},env)).status).toBe(403);
    }
    expect((await worker.request(playback,{method:"HEAD"},env)).status).toBe(403);
    expect((await worker.request(b.base+catalog,{},env)).status).toBe(200);
    for (const url of [catalog,stream,"/proxy/movie/tt1234567","/manifest.json"])
      expect((await worker.request(url,{},env)).status).toBe(404);
    expect((await worker.request("/admin/viewers",{},env)).status).toBe(401);
    expect((await worker.request("/build"+catalog,{},env)).status).toBe(403);
  });

  it("serves a no-store admin page without embedding the reindex secret", async () => {
    const response = await app.request("/admin", undefined, env);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const contentSecurityPolicy = response.headers.get("content-security-policy");
    expect(contentSecurityPolicy).toContain("default-src 'none'");
    expect(contentSecurityPolicy).toContain("connect-src 'self'");
    const html = await response.text();
    expect(html).toContain("Reindex ngay");
    expect(html).toContain("Tải danh sách thư viện");
    expect(html).toContain("Lưu và Reindex");
    expect(html).toContain("Xem file chưa ghép TMDB");
    expect(html).not.toContain(`value="${env.REINDEX_SECRET}"`);
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Function(script!)).not.toThrow();
  });

  it("reports unmatched files with a filename repair suggestion", async () => {
    kv.values.set("drive:index", JSON.stringify({
      "movie-unmatched": {
        modifiedTime: "2026-09-02T00:00:00.000Z",
        imdbId: null,
        parserVersion: 3,
        fileName: "The.Unknown.Movie.2025.1080p.mkv",
      },
      "episode-unmatched": {
        modifiedTime: "2026-09-02T00:00:00.000Z",
        imdbId: null,
        parserVersion: 3,
        fileName: "Dragon.Ball.E01.mkv",
        seriesFolderId: "dragon-folder",
      },
    }));

    expect((await app.request("/admin/unmatched", undefined, env)).status).toBe(401);
    const response = await app.request("/admin/unmatched", {
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      total: 2,
      items: [
        {
          fileName: "Dragon.Ball.E01.mkv",
          category: "series",
          suggestion: "Thư mục: tt0088509 - Ten Series (Nam); tập: S01E01 - Ten tap.mkv",
        },
        {
          fileName: "The.Unknown.Movie.2025.1080p.mkv",
          category: "movie",
          suggestion: expect.stringContaining("[tmdb-movie-ID]"),
        },
      ],
    });
  });

  it("loads environment Drive roots until an admin saves an override", async () => {
    env.GDRIVE_FOLDER_IDS = "second-folder-id";
    const response = await app.request("/admin/libraries", {
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      folderIds: ["folder", "second-folder-id"],
      source: "environment",
    });
  });

  it("lets an authorized admin replace and deduplicate the Drive root list", async () => {
    const first = "1FsK9iRyA8d36bbMBdyEgJHMFwQ6fV4yF";
    const second = "1MQHgDuM-j6fRGpdRbQqs8KRqfxmNk0JY";
    const saveResponse = await app.request("/admin/libraries", {
      method: "PUT",
      headers: {
        authorization: `Bearer ${env.REINDEX_SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ folderIds: [first, `https://drive.google.com/drive/u/0/folders/${second}`, first] }),
    }, env);
    expect(saveResponse.status).toBe(200);
    expect(await saveResponse.json()).toEqual({ folderIds: [first, second], saved: true });

    const loadResponse = await app.request("/admin/libraries", {
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    expect(await loadResponse.json()).toEqual({ folderIds: [first, second], source: "admin" });
  });

  it("protects Drive root management and rejects an empty list", async () => {
    expect((await app.request("/admin/libraries", undefined, env)).status).toBe(401);
    const response = await app.request("/admin/libraries", {
      method: "PUT",
      headers: {
        authorization: `Bearer ${env.REINDEX_SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ folderIds: [] }),
    }, env);
    expect(response.status).toBe(400);
  });

  it("uses the Admin-saved roots instead of the environment roots during reindex", async () => {
    const savedRoot = "1SavedRootFolderId1234567890";
    kv.values.set("config:gdrive_roots", JSON.stringify({ folderIds: [savedRoot] }));
    const queries: string[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      queries.push(new URL(String(input)).searchParams.get("q") ?? "");
      return Response.json({ files: [] });
    });

    const response = await app.request("/reindex", {
      method: "POST",
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ rootsConfigured: 1, rootsScanned: 1 });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain(`'${savedRoot}' in parents`);
    expect(queries[0]).not.toContain("'folder' in parents");
    fetchMock.mockRestore();
  });

  it("reads the catalog and supports search", async () => {
    const response = await app.request(
      "/catalog/movie/hoangthanh-mediahub.json?search=thu%20nghiem",
      undefined,
      env,
    );
    expect(await response.json()).toMatchObject({ metas: [{ id: "tt1234567", type: "movie" }] });
  });

  it("uses Stremio's 100-item catalog pages", async () => {
    const entries = Array.from({ length: 101 }, (_, index) => ({
      imdbId: `tt${String(index + 1).padStart(7, "0")}`,
      title: `Phim ${index + 1}`,
      poster: null,
      year: 2026,
    }));
    kv.values.set("catalog:index", JSON.stringify(entries));

    const firstPage = await app.request("/catalog/movie/hoangthanh-mediahub.json", undefined, env);
    const secondPage = await app.request("/catalog/movie/hoangthanh-mediahub.json?skip=100", undefined, env);
    const firstPayload = await firstPage.json() as { metas: unknown[] };
    const secondPayload = await secondPage.json() as { metas: unknown[] };
    expect(firstPayload.metas).toHaveLength(100);
    expect(secondPayload.metas).toHaveLength(1);
  });

  it.each([
    ["movie", "hoangthanh-mediahub", "catalog:index"],
    ["series", "hoangthanh-mediahub-series", "catalog:series:index"],
  ])("loads all %s pages through Stremio extra-argument paths", async (type, catalogId, key) => {
    const entries = Array.from({ length: 246 }, (_, index) => ({
      imdbId: `tt${String(index + 1).padStart(7, "0")}`,
      title: `Phim ${index + 1}`,
      poster: null,
      year: 2026,
    }));
    kv.values.set(key, JSON.stringify(entries));
    const pages: string[] = [];
    for (const skip of [0, 100, 200, 300]) {
      const response = await app.request(`/catalog/${type}/${catalogId}/skip=${skip}.json`, undefined, env);
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      const payload = await response.json() as { metas: { id: string; type: string }[] };
      expect(payload.metas).toHaveLength(Math.min(100, Math.max(0, entries.length - skip)));
      pages.push(...payload.metas.map((entry) => entry.id));
    }
    expect(pages).toEqual(entries.map((entry) => entry.imdbId));
    expect(new Set(pages).size).toBe(246);
  });

  it("decodes Stremio path search once and paginates the filtered catalog", async () => {
    const entries = Array.from({ length: 101 }, (_, index) => ({
      imdbId: `tt${String(index + 1).padStart(7, "0")}`,
      title: `Phim Việt & 100% + / # ${index}`,
      poster: null,
      year: 2026,
    }));
    kv.values.set("catalog:index", JSON.stringify([...entries, { ...entries[0], imdbId: "tt9999999", title: "Khác" }]));
    const search = encodeURIComponent("Phim Việt & 100% + / #");
    const response = await app.request(`/catalog/movie/hoangthanh-mediahub/search=${search}&skip=100.json`, undefined, env);
    expect(response.status).toBe(200);
    const payload = await response.json() as { metas: { id: string }[] };
    expect(payload.metas.map((entry) => entry.id)).toEqual([entries[100]!.imdbId]);
  });

  it.each(["-1", "100junk", "1.5", "9007199254740992"])("rejects an invalid Stremio offset %s", async (skip) => {
    const response = await app.request(`/catalog/movie/hoangthanh-mediahub/skip=${skip}.json`, undefined, env);
    expect(response.status).toBe(400);
  });

  it("does not accept a catalog extra path without the JSON suffix", async () => {
    expect((await app.request("/catalog/movie/hoangthanh-mediahub/skip=100", undefined, env)).status).toBe(404);
  });

  it("removes the old movie record when a file is renamed to a different IMDb ID", async () => {
    const fileId = "renamed-movie-file";
    kv.values.set("drive:index", JSON.stringify({
      [fileId]: {
        modifiedTime: "2026-09-01T00:00:00.000Z",
        imdbId: "tt1234567",
        parserVersion: 3,
        fileName: "tt1234567 - ABC (2022).mkv",
        mediaType: "movie",
      },
    }));

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/drive/v3/files?")) {
        return Response.json({ files: [{
          id: fileId,
          name: "tt1965046 - Rock of Ages The Rolling Stones (2008).mkv",
          mimeType: "video/x-matroska",
          size: "4096",
          modifiedTime: "2026-09-03T00:00:00.000Z",
        }] });
      }
      if (url.includes("/find/tt1965046")) {
        return Response.json({ movie_results: [{ id: 1965046, title: "Rock of Ages: The Rolling Stones" }] });
      }
      if (url.includes("/movie/1965046")) {
        return Response.json({
          id: 1965046,
          imdb_id: "tt1965046",
          title: "Rock of Ages: The Rolling Stones",
          release_date: "2008-01-01",
          overview: "",
          poster_path: null,
          backdrop_path: null,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await app.request("/reindex", {
      method: "POST",
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    expect(response.status).toBe(200);
    expect(await kv.get("movie:tt1234567")).toBeNull();
    expect(await kv.get("movie:tt1965046", "json")).toMatchObject({ imdbId: "tt1965046" });
    expect(await kv.get("catalog:index", "json")).toEqual([{
      imdbId: "tt1965046",
      title: "Rock of Ages: The Rolling Stones",
      poster: null,
      year: 2008,
    }]);
    fetchMock.mockRestore();
  });

  it("removes orphaned movie catalog records after a complete Drive scan", async () => {
    kv.values.set("drive:index", JSON.stringify({}));

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/drive/v3/files?")) return Response.json({ files: [] });
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await app.request("/reindex", {
      method: "POST",
      headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
    }, env);
    expect(response.status).toBe(200);
    expect(await kv.get("movie:tt1234567")).toBeNull();
    expect(await kv.get("catalog:index", "json")).toEqual([]);
    fetchMock.mockRestore();
  });

  it("distinguishes a completed scan from a fully matched library", async () => {
    const files = ["matched", "duplicate", "unmatched"].map((id) => ({
      id,
      name: id === "unmatched" ? "Unknown (2025).mkv" : "tt1234567 - Phim Thu Nghiem (2025).mkv",
      mimeType: "video/x-matroska",
      modifiedTime: movie.modifiedTime,
    }));
    kv.values.set("drive:index", JSON.stringify(Object.fromEntries(files.map((file) => [file.id, {
      modifiedTime: file.modifiedTime,
      imdbId: file.id === "unmatched" ? null : movie.imdbId,
      parserVersion: 3,
      fileName: file.name,
      mediaType: file.id === "unmatched" ? undefined : "movie",
    }]))));
    kv.values.set("catalog:series:index", "[]");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/drive/v3/files?")) return Response.json({ files });
      if (url.includes("/search/movie?")) return Response.json({ results: [] });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    try {
      const response = await app.request("/reindex", {
        method: "POST",
        headers: { authorization: `Bearer ${env.REINDEX_SECRET}` },
      }, env);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        scanned: 3, complete: true, indexed: 0, unmatched: 1,
        catalogMoviesTotal: 1, catalogSeriesTotal: 0,
        matchedFilesTotal: 2, unmatchedFilesTotal: 1, unprocessedFilesTotal: 0,
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("returns one series catalog item and its episode metadata", async () => {
    const catalogResponse = await app.request("/catalog/series/hoangthanh-mediahub-series.json", undefined, env);
    expect(await catalogResponse.json()).toMatchObject({ metas: [{ id: "tt0088509", type: "series", name: "Dragon Ball" }] });
    const metaResponse = await app.request("/meta/series/tt0088509.json", undefined, env);
    expect(await metaResponse.json()).toMatchObject({ meta: { id: "tt0088509", type: "series", videos: [{ id: "tt0088509:1:127", episode: 127 }] } });
  });

  it("returns a private proxy URL for a series episode", async () => {
    const response = await app.request("https://media.example/stream/series/tt0088509:1:127.json", undefined, env);
    const text = await response.text();
    expect(text).toContain(`https://media.example/v/${token}/proxy/series/tt0088509/1/127`);
    expect(text).not.toContain(seriesFiles.episodes["1:127"]!.driveFileId);
    expect(text).not.toContain("never-exposed-token");
  });

  it("never exposes the Drive file id or access token in stream results", async () => {
    const response = await app.request(
      "https://media.example/stream/movie/tt1234567.json",
      undefined,
      env,
    );
    const text = await response.text();
    expect(text).toContain(`https://media.example/v/${token}/proxy/movie/tt1234567`);
    expect(text).not.toContain(movie.driveFileId);
    expect(text).not.toContain("never-exposed-token");
  });

  it("forwards Range and streams the upstream body", async () => {
    const bytes = new Uint8Array(1024);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      expect(new Headers(init?.headers).get("range")).toBe("bytes=0-1023");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer never-exposed-token");
      return new Response(bytes, {
        status: 206,
        headers: {
          "content-type": "video/x-matroska",
          "content-length": "1024",
          "content-range": "bytes 0-1023/4096",
          "accept-ranges": "bytes",
        },
      });
    });
    const response = await app.request(
      "/proxy/movie/tt1234567",
      { headers: { range: "bytes=0-1023" } },
      env,
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-1023/4096");
    expect((await response.arrayBuffer()).byteLength).toBe(1024);
    fetchMock.mockRestore();
  });

  it("proxies a series episode without exposing Drive credentials", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer never-exposed-token");
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-range": "bytes 0-15/2048", "content-length": "16", "content-type": "video/x-matroska" } });
    });
    const response = await app.request("/proxy/series/tt0088509/1/127", { headers: { range: "bytes=0-15" } }, env);
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-15/2048");
    expect((await response.arrayBuffer()).byteLength).toBe(16);
    fetchMock.mockRestore();
  });

  it("parses the prescribed filename format", () => {
    expect(parseMovieFileName("tt1234567 - Ten Phim (2025).mkv")).toEqual({
      imdbId: "tt1234567",
      title: "Ten Phim",
      year: 2025,
    });
  });

  it("parses common scene-style filenames", () => {
    expect(parseMovieFileName("The.Dark.Knight.2008.1080p.BluRay.x265.mkv")).toEqual({
      imdbId: null,
      title: "The Dark Knight",
      year: 2008,
    });
  });

  it("parses season and episode numbers from series filenames", () => {
    expect(parseEpisodeFileName("Dragon.Ball.1986.ViE.E127.960p.mkv")).toEqual({ season: 1, episode: 127 });
    expect(parseEpisodeFileName("Show.S02E08.1080p.mkv")).toEqual({ season: 2, episode: 8 });
  });

  it("excludes episode filenames from the movie-only MVP", () => {
    expect(looksLikeEpisodeFileName("Dragon.Ball.1986.ViE.E129.960p.BluRay.mkv")).toBe(true);
    expect(looksLikeEpisodeFileName("Show.Name.S02E08.1080p.mkv")).toBe(true);
    expect(looksLikeEpisodeFileName("Big.Hero.6.2014.1080p.mkv")).toBe(false);
  });

  it("refreshes the Google token with enough margin for cron jitter", () => {
    const now = Date.now();
    const record = (remainingMs: number): AccessTokenRecord => ({
      accessToken: "token",
      obtainedAt: now - 1_000,
      expiresAt: now + remainingMs,
    });

    expect(tokenNeedsRefresh(record(21 * 60 * 1000), now)).toBe(false);
    expect(tokenNeedsRefresh(record(20 * 60 * 1000), now)).toBe(true);
    expect(tokenNeedsRefresh(null, now)).toBe(true);
  });
});
