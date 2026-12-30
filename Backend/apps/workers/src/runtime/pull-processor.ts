import { randomUUID } from "node:crypto";

import { DelayedError, UnrecoverableError, type Job, type Processor } from "bullmq";
import { z } from "zod";

import { laneOf, type BacklogGate } from "./backlog-gate";
import { pullLockKey } from "./pull-lock";

import type { IngestInput, IngestPipeline, IngestResult } from "./ingest-pipeline";
import type { PullLock } from "./pull-lock";
import type { TokenBucketLimiter } from "./token-bucket";

export const PULL_JOB_NAME = "pull";

const DEFAULT_MAX_RATE_LIMIT_DELAYS = 50;
const DEFAULT_MAX_BUCKET_WAIT_MS = 30_000;
const DELAY_JITTER_RATIO = 0.2;
const FORCED_LOCK_WAIT_MS = 5_000;

const ACCOUNT_ID = /^[A-Za-z0-9_.:-]+$/;

export const pullJobDataSchema = z.looseObject({
  platform: z.string().regex(/^[a-z][a-z0-9_]*$/),
  accountId: z.string().regex(ACCOUNT_ID),
  // A job that reads several accounts in one platform call (Adjust app groups) names them here; it may ingest for
  // these and only these. Without it the job ingests for `accountId` alone.
  accountIds: z.array(z.string().regex(ACCOUNT_ID)).min(1).max(200).optional(),
  date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  kind: z.string().regex(/^[a-z][a-z0-9_]*$/),
  rateLimitDelays: z.number().int().min(0).optional(),
  force: z.boolean().optional(),
});

export type PullJobData = z.output<typeof pullJobDataSchema>;

export type PullOutcome<R> = { status: "done"; value: R } | { status: "skipped"; reason: "locked" };

export interface RateLimitCause {
  // The quota shared with other accounts that is spent; without it only this account has to wait.
  quotaGroup?: string;
  detail?: string;
}

export class RateLimitedError extends Error {
  readonly quotaGroup: string | undefined;

  constructor(
    readonly retryAfterMs: number,
    readonly origin: "platform" | "bucket" | "lock" = "platform",
    cause: RateLimitCause = {},
  ) {
    super(
      `rate limited, retry after ${String(retryAfterMs)} ms` + (cause.detail === undefined ? "" : ` (${cause.detail})`),
    );
    this.name = "RateLimitedError";
    this.quotaGroup = cause.quotaGroup;
  }
}

export interface PullContext {
  job: Job;
  signal: AbortSignal;
  takeToken(cost?: number, quotaGroup?: string): Promise<void>;
  ingest(input: IngestInput): Promise<IngestResult>;
}

export type PullHandler<R> = (data: PullJobData, context: PullContext) => Promise<R>;

export type PlatformPullHandlers<R> = Readonly<Record<string, PullHandler<R>>>;

export class IngestScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestScopeError";
  }
}

function resolveHandler<R>(handlers: PullHandler<R> | PlatformPullHandlers<R>, platform: string): PullHandler<R> {
  if (typeof handlers === "function") {
    return handlers;
  }
  const handler = Object.hasOwn(handlers, platform) ? handlers[platform] : undefined;
  if (!handler) {
    throw new UnrecoverableError(`no pull handler for platform ${platform}`);
  }
  return handler;
}

export interface PutOffPull {
  platform: string;
  accountId: string;
  date: string;
  kind: string;
  until: Date;
}

// Told when a pull waits for a rate limit, the platform's or our own bucket for it. It must not reject.
export interface RateLimitListener {
  putOff(pull: PutOffPull): Promise<void>;
}

export interface PullProcessorDeps {
  lock: PullLock;
  limiter: TokenBucketLimiter;
  ingest: Pick<IngestPipeline, "ingest">;
  maxRateLimitDelays?: number;
  maxBucketWaitMs?: number;
  bucketReserveRatio?: number;
  // How long a forced pull waits before it tries a lock another job holds again.
  forcedLockWaitMs?: number;
  backlog?: { gate: BacklogGate; now?: () => number };
  rateLimited?: RateLimitListener;
  random?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

// Holds back whoever spends the quota the platform refused: every account of its group, or this account alone.
export async function blockAfterRefusal(
  limiter: Pick<TokenBucketLimiter, "block" | "blockGroup">,
  platform: string,
  accountId: string,
  refusal: RateLimitedError,
): Promise<void> {
  if (refusal.quotaGroup === undefined) {
    await limiter.block(platform, accountId, refusal.retryAfterMs);
  } else {
    await limiter.blockGroup(platform, refusal.quotaGroup, refusal.retryAfterMs);
  }
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createPullProcessor<R>(
  deps: PullProcessorDeps,
  handlers: PullHandler<R> | PlatformPullHandlers<R>,
): Processor {
  const maxDelays = deps.maxRateLimitDelays ?? DEFAULT_MAX_RATE_LIMIT_DELAYS;
  const maxBucketWaitMs = deps.maxBucketWaitMs ?? DEFAULT_MAX_BUCKET_WAIT_MS;
  const consumeOptions = deps.bucketReserveRatio === undefined ? {} : { reserveRatio: deps.bucketReserveRatio };
  const random = deps.random ?? Math.random;
  const sleep = deps.sleep ?? abortableSleep;

  return async (job, token) => {
    if (job.name !== PULL_JOB_NAME) {
      throw new UnrecoverableError(`pull processor cannot run job ${job.name}`);
    }
    const parsed = pullJobDataSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid pull job data: ${parsed.error.message}`);
    }
    const data = parsed.data;
    const scope = new Set(data.accountIds ?? [data.accountId]);
    const handler = resolveHandler(handlers, data.platform);
    const key = pullLockKey({ platform: data.platform, accountId: data.accountId, date: data.date, kind: data.kind });
    const jobId = job.id ?? randomUUID();

    // Hold the pull while data-core is behind, before any platform call or token is spent. The wait does not count
    // against the rate limit delays, so a long backlog never fails the job.
    if (deps.backlog !== undefined) {
      const lane = laneOf({ queue: job.queueName, kind: data.kind, date: data.date }, (deps.backlog.now ?? Date.now)());
      const verdict = await deps.backlog.gate.check(lane);
      if (!verdict.ok) {
        const waitMs = Math.ceil(verdict.retryAfterMs * (1 + DELAY_JITTER_RATIO * random()));
        await job.moveToDelayed(Date.now() + waitMs, token);
        throw new DelayedError();
      }
    }

    const takeToken = async (signal: AbortSignal, cost: number, quotaGroup?: string): Promise<void> => {
      const options = quotaGroup === undefined ? consumeOptions : { ...consumeOptions, quotaGroup };
      for (;;) {
        signal.throwIfAborted();
        const result = await deps.limiter.consume(data.platform, data.accountId, cost, options);
        if (result.allowed) {
          return;
        }
        if (result.reason === "blocked" || result.retryAfterMs > maxBucketWaitMs) {
          throw new RateLimitedError(result.retryAfterMs, "bucket");
        }
        await sleep(Math.ceil(result.retryAfterMs * (1 + DELAY_JITTER_RATIO * random())), signal);
      }
    };

    const run = (signal: AbortSignal): Promise<R> =>
      handler(data, {
        job,
        signal,
        takeToken: (cost = 1, quotaGroup) => takeToken(signal, cost, quotaGroup),
        ingest: (input) => {
          if (input.source !== data.platform || !scope.has(input.accountId)) {
            return Promise.reject(
              new IngestScopeError(
                `job for ${data.platform}/${data.accountId} cannot ingest ${input.source}/${input.accountId}`,
              ),
            );
          }
          return deps.ingest.ingest(data.force === true ? { ...input, force: true } : input, signal);
        },
      });

    try {
      const outcome = await deps.lock.withLock(key, run, `${jobId}:${randomUUID()}`);
      if (outcome.acquired) {
        return { status: "done", value: outcome.value } satisfies PullOutcome<R>;
      }
      const holder = await deps.lock.holder(key);
      if (holder?.owner.startsWith(`${jobId}:`)) {
        throw new RateLimitedError(Math.max(1, holder.remainingMs), "lock");
      }
      // The running pull may read other hours, and drops a payload it has seen before, so it does not stand in for a
      // forced one: that one waits its turn, and is only skipped when the lock stays taken.
      if (data.force === true && (data.rateLimitDelays ?? 0) < maxDelays) {
        throw new RateLimitedError(deps.forcedLockWaitMs ?? FORCED_LOCK_WAIT_MS, "lock");
      }
      return { status: "skipped", reason: "locked" } satisfies PullOutcome<R>;
    } catch (error) {
      if (error instanceof IngestScopeError) {
        throw new UnrecoverableError(error.message);
      }
      if (!(error instanceof RateLimitedError)) {
        throw error;
      }
      const delays = (data.rateLimitDelays ?? 0) + 1;
      if (delays > maxDelays) {
        throw new UnrecoverableError(`rate limit persisted after ${String(maxDelays)} delays`);
      }
      if (error.origin === "platform") {
        await blockAfterRefusal(deps.limiter, data.platform, data.accountId, error);
      }
      const delayMs = Math.ceil(error.retryAfterMs * (1 + DELAY_JITTER_RATIO * random()));
      const until = Date.now() + delayMs;
      await job.updateData({ ...data, rateLimitDelays: delays });
      if (error.origin !== "lock") {
        await deps.rateLimited?.putOff({
          platform: data.platform,
          accountId: data.accountId,
          date: data.date,
          kind: data.kind,
          until: new Date(until),
        });
      }
      await job.moveToDelayed(until, token);
      throw new DelayedError();
    }
  };
}
