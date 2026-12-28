import { setTimeout as wait } from "node:timers/promises";
import { isIP } from "node:net";
import { createHash } from "node:crypto";

const RETRYABLE = new Set([502, 503, 504]);

// Each edge instance has a finite local budget. Redis and application
// admission limits still apply at the API, including direct Android calls.
export type Lane = "email" | "auth" | "menu" | "images" | "merchant";
const maximum: Record<Lane, number> = {
  email: 3,
  auth: 24,
  menu: 100,
  images: 300,
  merchant: 120,
};
const buckets = new Map<string, number>();
let minute = -1;

export function allow(lane: Lane, client: string, now = Date.now()) {
  const current = Math.floor(now / 60000);
  if (current !== minute) {
    minute = current;
    buckets.clear();
  }
  const key =
    lane + ":" + createHash("sha256").update(client).digest("hex").slice(0, 24);
  const count = buckets.get(key) ?? 0;
  if (count >= maximum[lane] || (count === 0 && buckets.size >= 4096))
    return false;
  buckets.set(key, count + 1);
  return true;
}

export function throttle(req: Request, lane: Lane) {
  if (process.env.VERCEL !== "1") return;
  const client = req.headers.get("x-vercel-forwarded-for")?.trim() ?? "";
  if (allow(lane, isIP(client) ? client : "unknown")) return;
  return new Response(null, {
    status: 429,
    headers: { "Cache-Control": "private, no-store", "Retry-After": "60" },
  });
}

export function canRetry(method: string, status: number, attempt: number) {
  return method === "GET" && attempt < 2 && RETRYABLE.has(status);
}

// No cached responses, no background keepalives and no automatic write retries.
export async function backend(
  url: string,
  init: RequestInit,
  caller: AbortSignal,
  writeTimeout: number,
) {
  const method = init.method ?? "GET";
  const read = method === "GET" && init.body == null;
  const budget = AbortSignal.any([
    caller,
    AbortSignal.timeout(read ? 70000 : writeTimeout),
  ]);
  for (let attempt = 0; ; attempt++) {
    const signal = read
      ? AbortSignal.any([budget, AbortSignal.timeout(26000)])
      : budget;
    let response: Response;
    try {
      response = await fetch(url, { ...init, redirect: "error", signal });
    } catch (e) {
      if (
        !read ||
        budget.aborted ||
        !canRetry(method, 503, attempt) ||
        !(signal.aborted || e instanceof TypeError)
      )
        throw e;
      await wait(
        1000 * (attempt + 1) + Math.floor(Math.random() * 500),
        undefined,
        { signal: budget },
      );
      continue;
    }
    if (
      !read ||
      !canRetry(method, response.status, attempt) ||
      response.headers.has("retry-after")
    )
      return response;
    await response.body?.cancel();
    await wait(
      1000 * (attempt + 1) + Math.floor(Math.random() * 500),
      undefined,
      { signal: budget },
    );
  }
}
