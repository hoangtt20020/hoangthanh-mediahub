import { FramexClient, UpstreamError, mediaUrl } from "./framex";
import { apiType, mediaId } from "./identity";
import type { ApiList, ApiMedia, MediaType, Meta } from "./types";

export const PAGE_SIZE = 100;
const UPSTREAM_PAGE_SIZE = 20;

export function preview(item: ApiMedia, type: MediaType): Meta | null {
  if (!/^[1-9]\d{0,9}$/.test(String(item.id))) return null;
  if (item.type && item.type !== apiType(type)) return null;
  const name = item.title || item.name;
  if (!name) return null;
  return {
    id: mediaId(type, item.id), type, name,
    poster: mediaUrl(item.poster || item.image), background: mediaUrl(item.backdrop),
    description: item.overview, releaseInfo: item.year ? String(item.year) : undefined,
  };
}

export async function catalog(client: FramexClient, type: MediaType, skip: number, search: string): Promise<Meta[]> {
  // FrameXTV may filter a 20-item TMDB page down to 19 items. Stremio still
  // needs 100 items except at the true end. Preserve exact continuation offsets.
  const cursor = await client.cursor(type, search, skip);
  let page = cursor?.page ?? 1;
  let offset = cursor?.offset ?? 0;
  let discard = cursor ? 0 : skip;
  let totalPages: number | undefined;
  const collected: Meta[] = [];
  let pagesRead = 0;
  while (collected.length < PAGE_SIZE) {
    if (totalPages !== undefined && page > totalPages) break;
    if (pagesRead >= 40) throw new UpstreamError("Catalog cursor unavailable; load previous pages first");
    const count = pagesRead === 0 ? 1 : Math.min(5,
      Math.ceil((discard + PAGE_SIZE - collected.length) / UPSTREAM_PAGE_SIZE),
      totalPages === undefined ? 5 : totalPages - page + 1, 40 - pagesRead);
    const batch = await Promise.all(Array.from({ length: count }, async (_, index) => {
      const nextPage = page + index;
      const params: Record<string, string> = { type: apiType(type), page: String(nextPage) };
      if (search) params.q = search;
      const result = await client.get<ApiList>(search ? "/api/search" : "/api/discover", params, 300);
      if (!result.success || !Array.isArray(result.results)) throw new UpstreamError("FrameXTV catalog unavailable");
      return { page: nextPage, result };
    }));
    pagesRead += count;
    for (const item of batch) {
      if (Number.isSafeInteger(item.result.totalPages) && item.result.totalPages! >= 0) totalPages = item.result.totalPages;
      const metas = item.result.results.map((entry) => preview(entry, type)).filter((entry): entry is Meta => entry !== null);
      for (let index = offset; index < metas.length; index++) {
        if (discard > 0) { discard -= 1; continue; }
        collected.push(metas[index]!);
        if (collected.length === PAGE_SIZE) {
          await client.saveCursor(type, search, skip + PAGE_SIZE, item.page, index + 1);
          return collected;
        }
      }
      offset = 0;
      if (item.result.results.length === 0 && totalPages === undefined) return collected;
    }
    page += count;
  }
  return collected;
}
