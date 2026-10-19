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
  const startPage = Math.floor(skip / UPSTREAM_PAGE_SIZE) + 1;
  const offset = skip % UPSTREAM_PAGE_SIZE;
  const count = Math.ceil((offset + PAGE_SIZE) / UPSTREAM_PAGE_SIZE);
  const pages = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const page = startPage + index;
    const params: Record<string, string> = { type: apiType(type), page: String(page) };
    if (search) params.q = search;
    const result = await client.get<ApiList>(search ? "/api/search" : "/api/discover", params, 300);
    if (!result.success || !Array.isArray(result.results)) {
      throw new UpstreamError("FrameXTV catalog unavailable");
    }
    return result.results;
  }));
  return pages.flat().slice(offset, offset + PAGE_SIZE)
    .map((item) => preview(item, type)).filter((item): item is Meta => item !== null);
}
