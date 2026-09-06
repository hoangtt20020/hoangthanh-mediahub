import type { Context } from "hono";
import { errorMessage, log } from "../lib/log";
import type { Bindings } from "../lib/types";
import { getAccessToken, getDriveRoots, putAccessToken, putDriveRoots } from "../services/cache";
import { configuredDriveFolderIds, exchangeServiceAccountToken, tokenNeedsRefresh } from "../services/gdrive";
import { reindexDrive, ReindexError } from "../services/reindex";

const encoder = new TextEncoder();

async function safeSecretEquals(provided: string, expected: string): Promise<boolean> {
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index]! ^ b[index]!;
  return difference === 0;
}

async function isAuthorized(c: Context<{ Bindings: Bindings }>): Promise<boolean> {
  const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  const provided = bearer ?? c.req.query("secret") ?? "";
  return Boolean(provided && await safeSecretEquals(provided, c.env.REINDEX_SECRET));
}

function normalizeFolderId(value: string): string | null {
  const trimmed = value.trim();
  if (/^[A-Za-z0-9_-]{10,200}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.hostname !== "drive.google.com") return null;
    const match = url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,200})\/?$/i);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function adminLibraries(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  if (!(await isAuthorized(c))) return c.json({ error: "Unauthorized" }, 401);

  if (c.req.method === "GET") {
    const saved = await getDriveRoots(c.env.MEDIAHUB_KV);
    const folderIds = saved ?? configuredDriveFolderIds(c.env.GDRIVE_FOLDER_ID, c.env.GDRIVE_FOLDER_IDS);
    return c.json({ folderIds, source: saved ? "admin" : "environment" });
  }

  let body: { folderIds?: unknown };
  try {
    body = await c.req.json<{ folderIds?: unknown }>();
  } catch {
    return c.json({ error: "JSON không hợp lệ" }, 400);
  }
  if (!Array.isArray(body.folderIds)) return c.json({ error: "folderIds phải là một danh sách" }, 400);
  if (body.folderIds.length > 20) return c.json({ error: "Chỉ hỗ trợ tối đa 20 thư viện" }, 400);

  const normalized = body.folderIds.map((value) => typeof value === "string" ? normalizeFolderId(value) : null);
  if (normalized.some((value) => !value)) return c.json({ error: "Có Google Drive folder ID hoặc URL không hợp lệ" }, 400);
  const folderIds = [...new Set(normalized as string[])];
  if (folderIds.length === 0) return c.json({ error: "Phải giữ lại ít nhất một thư viện" }, 400);

  await putDriveRoots(c.env.MEDIAHUB_KV, folderIds);
  log("info", "drive_roots_updated", { rootsConfigured: folderIds.length });
  return c.json({ folderIds, saved: true });
}

export async function refreshTokenJob(env: Bindings, force = false): Promise<"refreshed" | "skipped"> {
  const cached = await getAccessToken(env.MEDIAHUB_KV);
  if (!force && !tokenNeedsRefresh(cached)) {
    log("info", "token_refresh_skipped", {
      remainingSeconds: cached ? Math.floor((cached.expiresAt - Date.now()) / 1000) : 0,
    });
    return "skipped";
  }
  const token = await exchangeServiceAccountToken(env);
  await putAccessToken(env.MEDIAHUB_KV, token);
  log("info", "token_refreshed", { expiresAt: new Date(token.expiresAt).toISOString() });
  return "refreshed";
}

export async function manualReindex(c: Context<{ Bindings: Bindings }>): Promise<Response> {
  if (!(await isAuthorized(c))) {
    log("warn", "reindex_unauthorized", { method: c.req.method });
    return c.json({ error: "Unauthorized" }, 401);
  }

  try {
    const result = await reindexDrive(c.env);
    return c.json(result, result.complete ? 200 : 202);
  } catch (error) {
    const status = error instanceof ReindexError ? error.status : 500;
    log("error", "reindex_failed", { error: errorMessage(error), status });
    return c.json({ error: errorMessage(error) }, status as 500 | 503);
  }
}

export function denyPublicRefresh(c: Context<{ Bindings: Bindings }>): Response {
  return c.json({ error: "Not found" }, 404);
}
