import { PULL_JOB_NAME } from "../runtime/pull-processor";

import type { QueueName } from "../runtime/queue-registry";
import type { Job, Queue } from "bullmq";

export const TODAY_QUEUE = "delivery-today" satisfies QueueName;
export const TODAY_CHECK_QUEUE = "delivery-today-check" satisfies QueueName;
export const VERIFY_JOB_NAME = "verify";

// What a pull of today is up to:
//  - live: running, queued, or held until data-core catches up; it needs nothing.
//  - retrying: failed on something transient and waits out its backoff.
//  - rate_limited: waits for the moment the platform (or our own token bucket) allows the next call.
//  - done: the platform was read, and what it answered is in or on its way to data-core.
//  - nothing_due: the platform has no ended hour of today to report yet.
//  - failed: used up its attempts.
//  - rejected: stopped on an error that a new attempt meets again (permission, bad request, persistent rate limit).
export type TodayJobState = "live" | "retrying" | "rate_limited" | "done" | "nothing_due" | "failed" | "rejected";

export interface TodayJob {
  id: string;
  platform: string;
  accountId: string;
  state: TodayJobState;
  reason?: string;
}

export interface VerifyData {
  slotMs: number;
}

export interface TodayJobs {
  // The whole-day delivery pulls of `date` that are still open, or that ended at or after `sinceMs`.
  find(date: string, sinceMs: number): Promise<TodayJob[]>;
  // Runs a job that waits out its backoff at once; false when it is no longer waiting.
  runNow(jobId: string): Promise<boolean>;
  verifyLater(data: VerifyData, delayMs: number): Promise<void>;
}

type QueueOf = (name: QueueName) => Pick<Queue, "add" | "getJob" | "getJobs">;

const MAX_FINISHED_JOBS = 2_000;
const NOTHING_DUE_REASONS = new Set(["nothing-to-pull", "nothing_to_pull", "not_started"]);
// BullMQ gives up on a job whose worker died twice. It says nothing about the pull itself, so it may run again.
const STALLED = "stalled";

interface PullData {
  platform: string;
  accountId: string;
  date: string;
  kind: string;
  hours?: number[];
  rateLimitDelays?: number;
}

interface PullReturn {
  status?: string;
  value?: { status?: string; reason?: string } | null;
}

type PullJob = Job<PullData, PullReturn | null>;

type JobEnd = "open" | "completed" | "failed";

// `end` is the BullMQ list the job was read from. The job itself does not tell: a pull that succeeded on a retry keeps
// the failedReason of the attempt before.
function stateOf(job: PullJob, end: JobEnd): TodayJobState | null {
  if (end === "open") {
    if ((job.data.rateLimitDelays ?? 0) > 0) return "rate_limited";
    return job.attemptsMade > 0 ? "retrying" : "live";
  }
  if (end === "failed") {
    const attemptsLeft = job.attemptsMade < (job.opts.attempts ?? 1);
    return attemptsLeft && !job.failedReason.includes(STALLED) ? "rejected" : "failed";
  }
  // A pull that found the lock taken read nothing.
  if (job.returnvalue?.status !== "done") return null;
  const value = job.returnvalue.value;
  return value?.status === "skipped" && NOTHING_DUE_REASONS.has(value.reason ?? "") ? "nothing_due" : "done";
}

export class BullTodayJobs implements TodayJobs {
  constructor(private readonly queueOf: QueueOf) {}

  async find(date: string, sinceMs: number): Promise<TodayJob[]> {
    const queue = this.queueOf(TODAY_QUEUE);
    // Open jobs are read first: one that ends between the reads is then seen twice, never missed.
    const open = (await queue.getJobs(["active", "waiting", "prioritized", "delayed"])) as PullJob[];
    const completed = (await queue.getJobs(["completed"], 0, MAX_FINISHED_JOBS - 1, false)) as PullJob[];
    const failed = (await queue.getJobs(["failed"], 0, MAX_FINISHED_JOBS - 1, false)) as PullJob[];
    const found = new Map<string, TodayJob>();
    const collect = (jobs: PullJob[], end: JobEnd): void => {
      for (const job of jobs) {
        // A job removed between the listing and the read comes back empty. A pull of a few missing hours does not
        // refresh the day, so it does not count.
        if (!(job as PullJob | undefined) || job.id === undefined || job.name !== PULL_JOB_NAME) continue;
        if (job.data.date !== date || job.data.kind !== "delivery" || job.data.hours !== undefined) continue;
        if (end !== "open" && (job.finishedOn ?? 0) < sinceMs) continue;
        const state = stateOf(job, end);
        if (state === null) {
          found.delete(job.id);
          continue;
        }
        const { platform, accountId } = job.data;
        const reason = end === "completed" ? undefined : job.failedReason;
        found.set(job.id, { id: job.id, platform, accountId, state, ...(reason ? { reason } : {}) });
      }
    };
    collect(open, "open");
    collect(completed, "completed");
    collect(failed, "failed");
    return [...found.values()];
  }

  async runNow(jobId: string): Promise<boolean> {
    const job = await this.queueOf(TODAY_QUEUE).getJob(jobId);
    if (!job || !(await job.isDelayed())) {
      return false;
    }
    try {
      await job.promote();
      return true;
    } catch (error) {
      // Its backoff may have ended in between, and then BullMQ has already taken it off the delayed set.
      if (await job.isDelayed()) throw error;
      return false;
    }
  }

  async verifyLater(data: VerifyData, delayMs: number): Promise<void> {
    await this.queueOf(TODAY_CHECK_QUEUE).add(VERIFY_JOB_NAME, data, {
      delay: delayMs,
      deduplication: { id: `${VERIFY_JOB_NAME}|${String(data.slotMs)}` },
    });
  }
}
