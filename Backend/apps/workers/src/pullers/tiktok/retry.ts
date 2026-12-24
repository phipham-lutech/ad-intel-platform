import { setTimeout as delay } from "node:timers/promises";

import { TiktokPlatformError } from "@adintel/platform-clients";

import type { TiktokRead } from "./ports";

export const READ_RETRY_DELAYS_MS: readonly number[] = [2_000, 10_000, 30_000];

// Codes that say the request itself is refused (denied object, bad parameter): the same request fails again.
const PERMANENT_CODES: ReadonlySet<number> = new Set([40001, 40002]);

export type RetrySleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface RetryOptions {
  delaysMs?: readonly number[];
  signal?: AbortSignal;
  sleep?: RetrySleep;
  warn?: (message: string) => void;
}

function isTransient(error: unknown): error is TiktokPlatformError {
  return (
    error instanceof TiktokPlatformError &&
    error.reason === "TIKTOK_UNAVAILABLE" &&
    (error.tiktokCode === undefined || !PERMANENT_CODES.has(error.tiktokCode))
  );
}

async function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  try {
    await delay(ms, undefined, signal === undefined ? {} : { signal });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

// Repeats a single failed read in place. The structure of a large advertiser takes thousands of requests over half an
// hour, and failing the job on one dropped connection would read all of them again. Rate limits and rejected
// credentials pass straight through. The warning carries the TikTok code, which the error message leaves out.
export function withReadRetry(read: TiktokRead, options: RetryOptions = {}): TiktokRead {
  const delaysMs = options.delaysMs ?? READ_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? abortableDelay;
  return async (path, query) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await read(path, query);
      } catch (error) {
        if (!isTransient(error)) {
          throw error;
        }
        const waitMs = delaysMs[attempt];
        const code = error.tiktokCode === undefined ? "none" : String(error.tiktokCode);
        const next = waitMs === undefined ? "giving up" : `retry in ${String(waitMs)} ms`;
        const advertiser = query.advertiser_id ?? "unknown";
        options.warn?.(
          `tiktok read ${path} of advertiser ${advertiser} failed (code ${code}): ${error.message} ${next}`,
        );
        if (waitMs === undefined) {
          throw error;
        }
        await sleep(waitMs, options.signal);
      }
    }
  };
}
