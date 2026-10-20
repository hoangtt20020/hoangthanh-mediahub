// Compatibility headers for the public FrameXTV JSON API, not playback headers.
// These do not guarantee bypassing WAFs, rate limits or quality restrictions.
export const FRAMEXTV_HEADERS = Object.freeze({
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36",
  Referer: "https://framextv.cc/",
  Origin: "https://framextv.cc",
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
});

export class MetadataHttpError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null = null) {
    super(`Metadata HTTP ${status}`);
    this.name = "MetadataHttpError";
  }
}
