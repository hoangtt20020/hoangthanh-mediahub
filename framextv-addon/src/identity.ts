import type { MediaType, ApiType } from "./types";

export function apiType(type: MediaType): ApiType { return type === "series" ? "tv" : "movie"; }
export function mediaType(value: string): MediaType | null {
  return value === "movie" || value === "series" ? value : null;
}
export function mediaId(type: MediaType, tmdb: string | number): string { return `framex:${type}:${tmdb}`; }
export interface Identity { type: MediaType; tmdb: string; season?: number; episode?: number }
export function parseId(value: string): Identity | null {
  const match = /^framex:(movie|series):([1-9]\d{0,9})(?::(\d{1,3}):([1-9]\d{0,3}))?$/.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const type = mediaType(match[1]);
  if (!type || (type === "movie" && match[3] !== undefined)) return null;
  return { type, tmdb: match[2], season: match[3] === undefined ? undefined : Number(match[3]),
    episode: match[4] === undefined ? undefined : Number(match[4]) };
}
