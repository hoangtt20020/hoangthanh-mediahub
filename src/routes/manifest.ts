import type { Context } from "hono";
import type { Bindings } from "../lib/types";

export function manifest(c: Context<{ Bindings: Bindings }>): Response {
  return c.json({
    id: "com.hoangthanh.mediahub",
    version: "1.2.0",
    name: "HoangThanh MediaHub",
    description: "Thư viện phim cá nhân từ Google Drive",
    resources: ["catalog", "meta", "stream"],
    types: ["movie", "series"],
    idPrefixes: ["tt"],
    catalogs: [
      {
        type: "movie",
        id: "hoangthanh-mediahub",
        name: "HoangThanh MediaHub - Movies",
        extra: [
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      },
      {
        type: "movie",
        id: "mediahub-imdb",
        name: "MediaHub – Điểm IMDb cao",
        extra: [{ name: "search" }, { name: "skip" }],
      },
      {
        type: "series",
        id: "hoangthanh-mediahub-series",
        name: "HoangThanh MediaHub - Series",
        extra: [
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      },
    ],
  });
}
