import { randomUUID } from "node:crypto";

import { DelayedError, UnrecoverableError, type Job, type Processor } from "bullmq";
import { z } from "zod";

import { pullLockKey } from "./pull-lock";

import type { IngestInput, IngestPipeline, IngestResult } from "./ingest-pipeline";
import type { PullLock } from "./pull-lock";
import type { TokenBucketLimiter } from "./token-bucket";

export const PULL_JOB_NAME = "pull";

const DEFAULT_MAX_RATE_LIMIT_DELAYS = 50;
const DELAY_JITTER_RATIO = 0.2;

export const pullJobDataSchema = z.looseObject({
  platform: z.string().regex(/^[a-z][a-z0-9_]*$/),
  accountId: z.string().regex(/^[A-Za-z0-9_.:-]+$/),
  date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  kind: z.string().regex(/^[a-z][a-z0-9_]*$/),
  rateLimitDelays: z.number().int().min(0).optional(),
});

export type PullJobData = z.output<typeof pullJobDataSchema>;

export type PullOutcome<R> = { status: "done"; value: R } | { status: "skipped"; reason: "locked" };

export class RateLimitedError extends Error {
  constructor(
    readonly retryAfterMs: number,
    readonly origin: "platform" | "bucket" = "platform",
  ) {
    super(`rate limited, retry after ${String(retryAfterMs)} ms`);
    this.name = "RateLimitedError";
  }
}

export interface PullContext {
  job: Job;
  takeToken(cost?: number): Promise<void>;
  ingest(input: IngestInput): Promise<IngestResult>;
}

export type PullHandler<R> = (data: PullJobData, context: PullContext) => Promise<R>;

export interface PullProcessorDeps {
  lock: PullLock;
  limiter: TokenBucketLimiter;
  ingest: Pick<IngestPipeline, "ingest">;
  maxRateLimitDelays?: number;
  random?: () => number;
}

export function createPullProcessor<R>(deps: PullProcessorDeps, handler: PullHandler<R>): Processor {
  const maxDelays = deps.maxRateLimitDelays ?? DEFAULT_MAX_RATE_LIMIT_DELAYS;
  const random = deps.random ?? Math.random;

  return async (job, token) => {
    const parsed = pullJobDataSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid pull job data: ${parsed.error.message}`);
    }
    const data = parsed.data;
    const key = pullLockKey({ platform: data.platform, accountId: data.accountId, date: data.date, kind: data.kind });
    const context: PullContext = {
      job,
      takeToken: async (cost = 1) => {
        const result = await deps.limiter.consume(data.platform, data.accountId, cost);
        if (!result.allowed) {
          throw new RateLimitedError(result.retryAfterMs, "bucket");
        }
      },
      ingest: (input) => deps.ingest.ingest(input),
    };

    try {
      const outcome = await deps.lock.withLock(key, () => handler(data, context), job.id ?? randomUUID());
      return outcome.acquired
        ? ({ status: "done", value: outcome.value } satisfies PullOutcome<R>)
        : ({ status: "skipped", reason: "locked" } satisfies PullOutcome<R>);
    } catch (error) {
      if (!(error instanceof RateLimitedError)) {
        throw error;
      }
      const delays = (data.rateLimitDelays ?? 0) + 1;
      if (delays > maxDelays) {
        throw new UnrecoverableError(`rate limit persisted after ${String(maxDelays)} delays`);
      }
      if (error.origin === "platform") {
        await deps.limiter.block(data.platform, data.accountId, error.retryAfterMs);
      }
      const delayMs = Math.ceil(error.retryAfterMs * (1 + DELAY_JITTER_RATIO * random()));
      await job.updateData({ ...data, rateLimitDelays: delays });
      await job.moveToDelayed(Date.now() + delayMs, token);
      throw new DelayedError();
    }
  };
}
