import { FramexClient } from "./framex";
import { MetadataHttpError } from "./http";

export function retryAfterMs(value: string | null, now = Date.now()): number | null {
  if (!value?.trim()) return null;
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

async function delay(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// 3 total calls (not 3 extra retries). The 8s seed budget reserves time for
// source metadata. A long Retry-After is never shortened to force a retry.
export async function seedWithRetry(
  client: FramexClient, id: string, headers: Record<string, string>, signal: AbortSignal,
): Promise<unknown> {
  const deadline = Date.now() + 8000;
  for (let attempt = 1; attempt <= 3; attempt++) {
    signal.throwIfAborted();
    const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(4000, deadline - Date.now())))]);
    try {
      return await client.webMetadata(`https://api.wecollege.net/seed?mediaId=${id}`, { headers, signal: attemptSignal });
    } catch (error) {
      if (!(error instanceof MetadataHttpError) || error.status !== 429) throw error;
      const waitMs = Math.max(500 * 2 ** (attempt - 1), retryAfterMs(error.retryAfter) ?? 0);
      if (attempt === 3 || signal.aborted || waitMs + 250 >= deadline - Date.now()) {
        client.diagnostics.push({ stage: "seed_retry", attempt, reason:
          attempt === 3 ? "attempts_exhausted" : "retry_after_exceeds_budget" });
        throw error;
      }
      client.diagnostics.push({ stage: "seed_retry", attempt, waitMs });
      console.log(JSON.stringify({ event: "framex_seed_retry", attempt, waitMs }));
      await delay(waitMs, signal);
    }
  }
  throw new Error("Seed attempts exhausted");
}
