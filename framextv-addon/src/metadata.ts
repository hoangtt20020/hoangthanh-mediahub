import { FramexClient, UpstreamError, mediaUrl } from "./framex";
import { apiType, mediaId, type Identity } from "./identity";
import { preview } from "./catalog";
import type { ApiDetails, ApiSeason, Meta, Video } from "./types";

export async function metadata(client: FramexClient, identity: Identity): Promise<Meta | null> {
  const details = await client.get<ApiDetails>("/api/details", { id: identity.tmdb, type: apiType(identity.type) }, 3600);
  if (!details.success) return null;
  if (String(details.id) !== identity.tmdb) throw new UpstreamError("Mismatched metadata ID");
  const meta = preview(details, identity.type);
  if (!meta) return null;
  meta.genres = details.genres;
  meta.cast = details.cast?.flatMap((actor) => actor.name ? [actor.name] : []);
  meta.runtime = details.runtime ? `${details.runtime} min` : undefined;
  if (identity.type !== "series") return meta;

  const seasons = (details.seasons ?? []).filter((season) =>
    Number.isInteger(season.number ?? season.season_number) && (season.number ?? season.season_number ?? 0) > 0);
  const videos: Video[] = [];
  // Enrich up to 20 seasons within the request budget. Later seasons still
  // appear with episode numbers from details; never silently truncate a show.
  for (let start = 0; start < seasons.length; start += 4) {
    const results = await Promise.all(seasons.slice(start, start + 4).map(async (season, offset) => {
      const number = season.number ?? season.season_number!;
      const count = Math.min(2000, Math.max(0, season.episodeCount ?? season.episode_count ?? 0));
      if (start + offset < 20) {
        try {
          const full = await client.get<ApiSeason>("/api/season", { id: identity.tmdb, season: String(number) }, 3600);
          if (full.success && Array.isArray(full.episodes) && full.episodes.length > 0) {
            return full.episodes.flatMap((episode): Video[] => {
              const n = episode.number ?? episode.episode_number;
              if (!n || !Number.isInteger(n) || n < 1) return [];
              return [{ id: `${mediaId("series", identity.tmdb)}:${number}:${n}`,
                season: number, episode: n, title: episode.name || `Tập ${n}`,
                released: episode.air_date ? `${episode.air_date}T00:00:00.000Z` : undefined,
                overview: episode.overview, thumbnail: mediaUrl(episode.still || episode.still_path) }];
            });
          }
        } catch { /* Keep the season selectable if its enrichment fails. */ }
      }
      return Array.from({ length: count }, (_, index): Video => ({
        id: `${mediaId("series", identity.tmdb)}:${number}:${index + 1}`,
        season: number, episode: index + 1, title: `Tập ${index + 1}`,
      }));
    }));
    videos.push(...results.flat());
  }
  meta.videos = videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return meta;
}
