import sharp from "sharp";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";

export async function renderPoster(id, source, rating, directory) {
  if (!source || !rating || !/^tt\d{7,10}$/.test(id)) return;
  const score = Number(rating);
  if (!(score >= 1 && score <= 10)) return;
  const url = new URL(source);
  if (url.origin !== "https://image.tmdb.org") return;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Poster HTTP ${res.status} for ${id}`);
  const label = Buffer.from(`<svg width="500" height="750" xmlns="http://www.w3.org/2000/svg">
    <rect x="14" y="664" width="224" height="70" rx="13" fill="#101018" opacity=".95"/>
    <rect x="23" y="675" width="110" height="48" rx="6" fill="#f5c518"/>
    <g font-family="DejaVu Sans,sans-serif" font-weight="bold" text-anchor="middle">
      <text x="78" y="710" font-size="31">IMDb</text>
      <text x="183" y="716" font-size="48" fill="white">${score.toFixed(1)}</text>
    </g></svg>`);
  const bytes = await sharp(Buffer.from(await res.arrayBuffer())).resize(500, 750, { fit: "cover" })
    .composite([{ input: label }]).jpeg({ quality: 84 }).toBuffer();
  const name = `${id}-${createHash("sha256").update(bytes).digest("hex").slice(0,12)}.jpg`;
  await writeFile(new URL(name, directory), bytes);
  return `/posters/${name}`;
}
