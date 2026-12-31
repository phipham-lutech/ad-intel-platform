import { Queue, Worker, type JobsOptions, type Processor, type WorkerOptions } from "bullmq";

import type { Redis } from "ioredis";

export type QueueSchedule =
  | { type: "cron"; pattern: string; tz: string }
  | { type: "every"; everyMs: number; offsetMs?: number }
  | { type: "after"; event: string }
  | { type: "on-demand" };

export interface QueueDefinition {
  name: string;
  schedule: QueueSchedule;
  priority: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const IN_FLIGHT_POLL_MS = 200;
const REPORTING_TZ = "Asia/Ho_Chi_Minh";

export const DAILY_EVALUATION_EVENT = "evaluation.daily-completed";

export const DEFAULT_DELIVERY_TODAY_EVERY_MS = 15 * MINUTE_MS;

// Without an offset BullMQ starts an `every` repeat the moment its scheduler is made and keeps that phase, so a
// 15-minute queue could tick at :07, :22, ... and two deployments would tick at different minutes. An offset puts the
// ticks on multiples of the interval plus the offset (UTC; Asia/Ho_Chi_Minh is a whole hour ahead, so an hour slot is
// the same minute in both). The offsets differ per queue so the queues that share an hour do not all start in the same
// minute. Short background loops (1 and 5 minutes) keep no offset: their phase does not matter.

const PRIORITY_CRITICAL = 1;
const PRIORITY_HOT = 2;
const PRIORITY_REGULAR = 3;
const PRIORITY_BACKGROUND = 4;
const PRIORITY_AI = 5;
const PRIORITY_BACKFILL = 10;

export const QUEUE_DEFINITIONS = [
  {
    name: "fx-daily",
    schedule: { type: "cron", pattern: "5 0 * * *", tz: REPORTING_TZ },
    priority: PRIORITY_CRITICAL,
  },
  // Today (age 0) of every platform, on its own queue, so no older day or backfill can hold it back. Its interval
  // is set by DELIVERY_TODAY_EVERY_MS (default 15 minutes).
  {
    name: "delivery-today",
    schedule: { type: "every", everyMs: DEFAULT_DELIVERY_TODAY_EVERY_MS, offsetMs: MINUTE_MS },
    priority: PRIORITY_CRITICAL,
  },
  // Two minutes after each delivery-today tick, before outside callers read at :05, :20, :35 and :50: finds the pulls
  // of that tick that failed, wait for a retry or never ran, and mends only those (see repairToday). It keeps the
  // interval of delivery-today.
  {
    name: "delivery-today-check",
    schedule: { type: "every", everyMs: DEFAULT_DELIVERY_TODAY_EVERY_MS, offsetMs: 3 * MINUTE_MS },
    priority: PRIORITY_CRITICAL,
  },
  // Compares today of every Ad Account with the totals its platform reports, on the interval of delivery-today, and
  // queues a forced pull where they differ (see checkValues). delivery-today-check only knows whether a pull ran.
  {
    name: "delivery-value-check",
    schedule: { type: "every", everyMs: DEFAULT_DELIVERY_TODAY_EVERY_MS, offsetMs: 3 * MINUTE_MS },
    priority: PRIORITY_CRITICAL,
  },
  {
    name: "delivery-hot",
    schedule: { type: "every", everyMs: HOUR_MS, offsetMs: 5 * MINUTE_MS },
    priority: PRIORITY_HOT,
  },
  {
    name: "delivery-stabilize",
    schedule: { type: "every", everyMs: 4 * HOUR_MS, offsetMs: 35 * MINUTE_MS },
    priority: PRIORITY_REGULAR,
  },
  {
    name: "structure-sync",
    schedule: { type: "every", everyMs: HOUR_MS, offsetMs: 20 * MINUTE_MS },
    priority: PRIORITY_REGULAR,
  },
  {
    name: "cohort-maturity",
    schedule: { type: "cron", pattern: "0 2 * * *", tz: REPORTING_TZ },
    priority: PRIORITY_REGULAR,
  },
  // Lists the Ad Accounts of every credential and reads their status again, at 01:50, 07:50, 13:50 and 19:50 UTC+7: a
  // few calls per credential, away from the pulls of the full hour (see runAccountDiscovery).
  {
    name: "account-discovery",
    schedule: { type: "every", everyMs: 6 * HOUR_MS, offsetMs: 50 * MINUTE_MS },
    priority: PRIORITY_BACKGROUND,
  },
  // Adjust today, on its own queue so the slow T-7..T-0 by-country pulls on mmp-hot never hold it back. Every tick also
  // reads today by country, and the first tick of an hour reads the cohort of T-7..T-1 after it (see planMmpToday).
  {
    name: "mmp-today",
    schedule: { type: "every", everyMs: 15 * MINUTE_MS, offsetMs: 3 * MINUTE_MS },
    priority: PRIORITY_CRITICAL,
  },
  // SKAN and the cohort by country of T-7..T-0: SKAN postbacks land a day or more late and by country is heavy, so an
  // hourly read is enough.
  { name: "mmp-hot", schedule: { type: "every", everyMs: HOUR_MS, offsetMs: 8 * MINUTE_MS }, priority: PRIORITY_HOT },
  { name: "reconcile-requests", schedule: { type: "every", everyMs: MINUTE_MS }, priority: PRIORITY_BACKGROUND },
  {
    name: "reconciliation",
    schedule: { type: "cron", pattern: "0 3 * * *", tz: REPORTING_TZ },
    priority: PRIORITY_BACKGROUND,
  },
  { name: "backfill", schedule: { type: "on-demand" }, priority: PRIORITY_BACKFILL },
  {
    name: "enrichment-sync",
    schedule: { type: "every", everyMs: 15 * MINUTE_MS, offsetMs: 7 * MINUTE_MS },
    priority: PRIORITY_BACKGROUND,
  },
  {
    name: "gap-recovery",
    schedule: { type: "every", everyMs: 30 * MINUTE_MS, offsetMs: 10 * MINUTE_MS },
    priority: PRIORITY_REGULAR,
  },
  // Today must never be missing, so it has a check of its own, more often than the T-0..T-14 scan (see runGapToday).
  // It only enqueues, so it costs one query when nothing is missing.
  {
    name: "gap-today",
    schedule: { type: "every", everyMs: 5 * MINUTE_MS, offsetMs: 4 * MINUTE_MS },
    priority: PRIORITY_CRITICAL,
  },
  // Reads every stored credential secret and calls no platform, so it costs a few queries (see runCredentialCheck).
  { name: "credential-check", schedule: { type: "every", everyMs: 5 * MINUTE_MS }, priority: PRIORITY_REGULAR },
  // Asks the platform of every credential in `error` whether it works again (see recoverCredentials). All Ad Accounts
  // of such a credential stand still, so it runs often; it costs one call per credential in error.
  {
    name: "credential-recovery",
    schedule: { type: "every", everyMs: 10 * MINUTE_MS, offsetMs: 2 * MINUTE_MS },
    priority: PRIORITY_CRITICAL,
  },
  // Spec 8.2 runs ai-attributes continuously under a budget: a short tick lets AI-005 pick the next creatives and stop
  // for the day once the budget is spent.
  { name: "ai-attributes", schedule: { type: "every", everyMs: 5 * MINUTE_MS }, priority: PRIORITY_AI },
  // video-facts streams a few videos per tick from Meta, makes a 480p proxy and asks the model for their facts; one
  // video takes up to a few minutes, so it has its own queue and never holds the enrichment sync back.
  { name: "video-facts", schedule: { type: "every", everyMs: 5 * MINUTE_MS }, priority: PRIORITY_AI },
  // ai-insights has no clock: the daily Evaluation enqueues it when it finishes (spec 8.2, AI-004).
  { name: "ai-insights", schedule: { type: "after", event: DAILY_EVALUATION_EVENT }, priority: PRIORITY_AI },
] as const satisfies readonly QueueDefinition[];

export type QueueName = (typeof QUEUE_DEFINITIONS)[number]["name"];

export const QUEUE_NAMES: readonly QueueName[] = QUEUE_DEFINITIONS.map((definition) => definition.name);

export const TICK_JOB_NAME = "tick";

export interface PullBudget {
  bucketReserveRatio: number;
  maxConcurrency: number | null;
}

// BullMQ priority only orders jobs inside one queue. Backfill shares the per-account token bucket with the hot tier, so
// it may only spend the top `share` of the bucket and runs one job at a time (spec 7.5b). The rest of the bucket stays
// reserved for Hot and Stabilization pulls.
export const DEFAULT_BACKFILL_BUCKET_SHARE = 0.2;

export function backfillPullBudget(share: number = DEFAULT_BACKFILL_BUCKET_SHARE): PullBudget {
  if (!(share > 0 && share < 1)) {
    throw new RangeError(`backfill bucket share ${String(share)} must be above 0 and below 1`);
  }
  return { bucketReserveRatio: Math.round((1 - share) * 1e6) / 1e6, maxConcurrency: 1 };
}

export const BACKFILL_PULL_BUDGET: PullBudget = backfillPullBudget();
const DEFAULT_PULL_BUDGET: PullBudget = { bucketReserveRatio: 0, maxConcurrency: null };

// The older delivery days and the structure draw on the same per-account bucket as delivery-today, and their ticks can
// overlap it. They leave this part of the bucket alone, so today's pull always finds tokens: 2 of TikTok's 5, 4 of the
// 10 of Meta and Google.
export const TODAY_BUCKET_RESERVE_RATIO = 0.4;
const BEHIND_TODAY_PULL_BUDGET: PullBudget = {
  bucketReserveRatio: TODAY_BUCKET_RESERVE_RATIO,
  maxConcurrency: null,
};
const BEHIND_TODAY_QUEUES: ReadonlySet<QueueName> = new Set(["delivery-hot", "delivery-stabilize", "structure-sync"]);

export function pullBudget(name: QueueName, backfillShare?: number): PullBudget {
  if (name !== "backfill") {
    return BEHIND_TODAY_QUEUES.has(name) ? BEHIND_TODAY_PULL_BUDGET : DEFAULT_PULL_BUDGET;
  }
  return backfillShare === undefined ? BACKFILL_PULL_BUDGET : backfillPullBudget(backfillShare);
}

export const MAX_ATTEMPTS = 5;
export const BACKOFF_BASE_MS = 30_000;
export const BACKOFF_JITTER = 0.5;

export function queueDefinition(name: QueueName): QueueDefinition {
  const definition = QUEUE_DEFINITIONS.find((candidate) => candidate.name === name);
  if (!definition) {
    throw new Error(`unknown queue ${name}`);
  }
  return definition;
}

export interface QueueRegistryOptions {
  prefix?: string;
  backoffBaseMs?: number;
  closeGraceMs?: number;
  // Interval of a queue with an "every" schedule, set from the environment in place of its default.
  everyMs?: Partial<Record<QueueName, number>>;
}

export class QueueRegistry {
  private readonly queues = new Map<QueueName, Queue>();
  private readonly workers = new Set<Worker>();
  private readonly inFlight = new Map<Worker, number>();

  constructor(
    private readonly connection: Redis,
    private readonly options: QueueRegistryOptions = {},
  ) {}

  queue(name: QueueName): Queue {
    const existing = this.queues.get(name);
    if (existing) {
      return existing;
    }
    const created = new Queue(name, {
      connection: this.connection,
      ...(this.options.prefix === undefined ? {} : { prefix: this.options.prefix }),
      defaultJobOptions: this.jobOptions(name),
    });
    this.queues.set(name, created);
    return created;
  }

  worker(name: QueueName, processor: Processor, options: Partial<WorkerOptions> = {}): Worker {
    const tracked: Processor = async (...args) => {
      this.inFlight.set(created, (this.inFlight.get(created) ?? 0) + 1);
      try {
        const result: unknown = await processor(...args);
        return result;
      } finally {
        this.inFlight.set(created, (this.inFlight.get(created) ?? 1) - 1);
      }
    };
    const created = new Worker(name, tracked, {
      connection: this.connection,
      ...(this.options.prefix === undefined ? {} : { prefix: this.options.prefix }),
      ...options,
    });
    this.workers.add(created);
    return created;
  }

  // Writes the repeat tick of every queue in `served` that has a clock, and removes the tick of every other queue: a
  // queue without a worker would only pile up ticks nobody takes (watch report F1). Without `served` every queue with
  // a clock gets its tick.
  async syncSchedulers(served: Iterable<QueueName> = QUEUE_NAMES): Promise<void> {
    const serving = new Set(served);
    for (const definition of QUEUE_DEFINITIONS) {
      const schedule: QueueSchedule = definition.schedule;
      if (schedule.type === "on-demand" || schedule.type === "after") {
        continue;
      }
      if (!serving.has(definition.name)) {
        await this.queue(definition.name).removeJobScheduler(`${definition.name}-schedule`);
        continue;
      }
      const id = `${definition.name}-schedule`;
      const queue = this.queue(definition.name);
      let repeat: { pattern: string; tz: string } | { every: number; offset?: number };
      if (schedule.type === "cron") {
        repeat = { pattern: schedule.pattern, tz: schedule.tz };
      } else {
        const every = this.options.everyMs?.[definition.name] ?? schedule.everyMs;
        // An interval set from the environment may be shorter than the default offset.
        const offset = schedule.offsetMs === undefined ? 0 : schedule.offsetMs % every;
        repeat = offset > 0 ? { every, offset } : { every };
        if (offset > 0) {
          await this.moveOntoSlot(queue, id, every, offset);
        }
      }
      await queue.upsertJobScheduler(id, repeat, {
        name: TICK_JOB_NAME,
        data: { queue: definition.name },
      });
    }
  }

  // BullMQ keeps the phase of a scheduler whose interval did not change, so a tick made before its slot was fixed would
  // stay off it. Removing it lets the upsert that follows start it on the slot; the cycle in between is skipped.
  private async moveOntoSlot(queue: Queue, id: string, every: number, offset: number): Promise<void> {
    const existing = await queue.getJobScheduler(id);
    if (existing?.every === every && typeof existing.next === "number" && existing.next % every !== offset) {
      await queue.removeJobScheduler(id);
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.workers].map((worker) => this.closeWorker(worker)));
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.workers.clear();
    this.queues.clear();
  }

  // A worker stops taking jobs and waits for the one in flight, but only for the grace period: after that it is closed
  // by force and the job is left to BullMQ's stalled check, which hands it to the next worker. BullMQ cannot force a
  // worker that is already closing, so the wait happens before close() and uses our own count of jobs in flight.
  private async closeWorker(worker: Worker): Promise<void> {
    const graceMs = this.options.closeGraceMs;
    if (graceMs === undefined) {
      await worker.close();
      return;
    }
    await worker.pause(true);
    const deadline = Date.now() + graceMs;
    while ((this.inFlight.get(worker) ?? 0) > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, IN_FLIGHT_POLL_MS));
    }
    await worker.close((this.inFlight.get(worker) ?? 0) > 0);
  }

  private jobOptions(name: QueueName): JobsOptions {
    return {
      attempts: MAX_ATTEMPTS,
      priority: queueDefinition(name).priority,
      backoff: { type: "exponential", delay: this.options.backoffBaseMs ?? BACKOFF_BASE_MS, jitter: BACKOFF_JITTER },
      removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 5000 },
    };
  }
}
