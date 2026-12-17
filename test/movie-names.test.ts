import { afterEach, expect, it, vi } from "vitest";
import { parseMovieFileName, resolveMovie } from "../src/services/tmdb";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["1998.A.Bugs.Life.1998.ViE.1080p.mkv", "A Bugs Life", 1998],
  ["2006.Doraemon.Nobita.Dinosaur.Bluray.VIE.mkv", "Doraemon Nobita Dinosaur", 2006],
  ["2008.Doraemon.The.Green.Giant.Legend.Bluray.VIE.mkv", "Doraemon The Green Giant Legend", 2008],
  ["2008.WALL-E.2008.ViE.1080p.mkv", "WALL-E", 2008],
  ["2009.Doraemon.Spaceblazer.Bluray.VIE.mkv", "Doraemon Spaceblazer", 2009],
  ["2009.Up.2009.ViE.1080p.mkv", "Up", 2009],
  ["2010.Doraemon.The.Great.Battle.of.the.Mermaid.King.Bluray.VIE.mkv", "Doraemon The Great Battle of the Mermaid King", 2010],
  ["Cuộc Phiêu Lưu Của Nhà Croods (2013) LT - The Croods.mkv", "The Croods", 2013],
  ["tt527774 - Raya and the Last Dragon ViEDuB.1080p.mkv", "Raya and the Last Dragon", null],
  ["1917 (2019).mkv", "1917", 2019],
] as const)("extracts title and year from %s", (name, title, year) => {
  expect(parseMovieFileName(name)).toMatchObject({ title, year });
});

function resolve(name: string) {
  return resolveMovie({ name, id: "file", modifiedTime: "", mimeType: "video/x-matroska", folderPath: [] }, "test");
}

it.each(["1052946", "1372489"])("looks up explicit movie tag %s directly", async id => {
  const fetcher = vi.fn(async () => Response.json({ imdb_id: "tt1234567", title: "Nobita" }));
  vi.stubGlobal("fetch", fetcher);
  expect(await resolve(`[2023] Nobita [tmdb-movie-${id}].mkv`)).toMatchObject({ movie: { title: "Nobita" } });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`/movie/${id}?`));
});

it.each([
  ["Ferdinand phiêu lưu ký LT.mkv", "Ferdinand"],
  ["Madagascar.1.2005.ViE.BluRay.1080p.mkv", "Madagascar"],
])("tries an exact shorter title for %s", async (name, title) => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ results: [] }))
    .mockResolvedValueOnce(Response.json({ results: [{ id: 123, original_title: title }] }))
    .mockResolvedValueOnce(Response.json({ title, imdb_id: "tt1234567" }));
  vi.stubGlobal("fetch", fetcher);
  expect(await resolve(name)).toMatchObject({ movie: { title } });
  expect(new URL(fetcher.mock.calls[1]![0]).searchParams.get("query")).toBe(title);
});
