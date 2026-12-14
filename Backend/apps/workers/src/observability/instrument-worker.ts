import { IngestionMetrics, type Logger } from "@adintel/shared";

import { isFinalFailure } from "../runtime/dead-letter";
import { PULL_JOB_NAME } from "../runtime/pull-processor";

import type { Job, Worker } from "bullmq";

function secondsBetween(startMs: number, endMs: number | undefined): number {
  return Math.max(0, ((endMs ?? Date.now()) - startMs) / 1000);
}

// Only pull jobs are ingestion work; scheduler ticks and other jobs are not measured. A failure is counted once, when
// it is final, so retries do not inflate the outcome counter. The job payload is never logged.
export function instrumentWorker(worker: Worker, queue: string, metrics: IngestionMetrics, logger: Logger): void {
  const tier = IngestionMetrics.tierOfQueue(queue);
  const base = (job: Job) => ({ queue, jobId: job.id ?? "unknown", job: job.name, attempts: job.attemptsMade });
  worker.on("completed", (job) => {
    const seconds = secondsBetween(job.timestamp, job.finishedOn);
    if (tier !== null && job.name === PULL_JOB_NAME) metrics.observe(tier, seconds, "completed");
    logger.info({ ...base(job), durationSeconds: seconds }, "job completed");
  });
  worker.on("failed", (job, error) => {
    if (!job) return;
    const final = isFinalFailure(job, error);
    if (final && tier !== null && job.name === PULL_JOB_NAME) {
      metrics.observe(tier, secondsBetween(job.timestamp, job.finishedOn), "failed");
    }
    logger.warn({ ...base(job), final, err: error }, "job failed");
  });
}
