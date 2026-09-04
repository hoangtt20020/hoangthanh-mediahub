import type { Context } from "hono";
import { errorMessage, log } from "../lib/log";
import type { Bindings } from "../lib/types";
import { getAccessToken, putAccessToken } from "../services/cache";
import { exchangeServiceAccountToken, tokenNeedsRefresh } from "../services/gdrive";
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
  const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  const provided = bearer ?? c.req.query("secret") ?? "";
  if (!provided || !(await safeSecretEquals(provided, c.env.REINDEX_SECRET))) {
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
