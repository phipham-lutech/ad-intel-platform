import { TiktokClient, TiktokPlatformError, type FetchLike } from "@adintel/platform-clients";

import { RateLimitedError } from "../../runtime/pull-processor";

import type { TiktokRead } from "./ports";

export const DEFAULT_RATE_LIMIT_DELAY_MS = 60_000;
const MIN_RATE_LIMIT_DELAY_MS = 1_000;
const MAX_RATE_LIMIT_DELAY_MS = 15 * 60_000;

// UNVERIFIED(SPK-003): TikTok answers a rate limit with HTTP 200 and code 40100 (documented, not yet measured)
const TIKTOK_RATE_LIMIT_CODE = 40100;

export interface ReaderDeps {
  fetch?: FetchLike;
  timeoutMs?: number;
}

function retryAfterMs(header: string | null): number {
  if (header === null) {
    return DEFAULT_RATE_LIMIT_DELAY_MS;
  }
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay)
    ? Math.min(Math.max(Math.ceil(delay), MIN_RATE_LIMIT_DELAY_MS), MAX_RATE_LIMIT_DELAY_MS)
    : DEFAULT_RATE_LIMIT_DELAY_MS;
}

// One authenticated GET per call. Every request first takes a token of the Ad Account bucket. A rate limit (HTTP 429 or
// the TikTok code) becomes a RateLimitedError so the job is delayed without costing an attempt; any other failure
// stays a TiktokPlatformError for the caller (rejected credential) or for BullMQ (retry, then dead letter). The job
// signal also aborts a request in flight, so a job that lost its lock stops at once instead of at the client timeout.
export function createReader(
  deps: ReaderDeps,
  accessToken: string,
  takeToken: () => Promise<void>,
  signal?: AbortSignal,
): TiktokRead {
  const send = deps.fetch ?? fetch;
  return async (path, query) => {
    await takeToken();
    let status = 0;
    let retryAfter: string | null = null;
    const observing: FetchLike = async (url, init) => {
      const signals = [init?.signal, signal].filter((candidate): candidate is AbortSignal => candidate != null);
      const response = await send(url, { ...init, signal: AbortSignal.any(signals) });
      status = response.status;
      retryAfter = response.headers.get("Retry-After");
      return response;
    };
    const client = new TiktokClient({
      fetch: observing,
      ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
    });
    try {
      return await client.read(path, query, accessToken);
    } catch (error) {
      signal?.throwIfAborted();
      if (status === 429) {
        throw new RateLimitedError(retryAfterMs(retryAfter), "platform");
      }
      if (error instanceof TiktokPlatformError && error.tiktokCode === TIKTOK_RATE_LIMIT_CODE) {
        throw new RateLimitedError(DEFAULT_RATE_LIMIT_DELAY_MS, "platform");
      }
      throw error;
    }
  };
}
