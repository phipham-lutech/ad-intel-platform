import { Queue, type Job, type Worker } from "bullmq";

import type { Redis } from "ioredis";

export const DEAD_LETTER_QUEUE_NAME = "dead-letter";

export interface DeadLetterEntry {
  queue: string;
  jobId: string;
  name: string;
  data: unknown;
  attemptsMade: number;
  failedReason: string;
  failedAt: string;
}

export interface DeadLetterJobRef {
  queue: string;
  jobId: string;
}

export interface DeadLetterOptions {
  prefix?: string;
  clock?: () => Date;
  onRecordError?: (error: unknown, job: DeadLetterJobRef) => void;
}

export function isFinalFailure(job: Job, error: Error): boolean {
  return error.name === "UnrecoverableError" || job.attemptsMade >= (job.opts.attempts ?? 1);
}

export class DeadLetterQueue {
  readonly queue: Queue<DeadLetterEntry>;
  private readonly clock: () => Date;
  private readonly onRecordError: (error: unknown, job: DeadLetterJobRef) => void;

  constructor(connection: Redis, options: DeadLetterOptions = {}) {
    this.clock = options.clock ?? (() => new Date());
    this.onRecordError = options.onRecordError ?? (() => undefined);
    this.queue = new Queue<DeadLetterEntry>(DEAD_LETTER_QUEUE_NAME, {
      connection,
      ...(options.prefix === undefined ? {} : { prefix: options.prefix }),
      defaultJobOptions: { removeOnComplete: false, removeOnFail: false },
    });
  }

  // BullMQ also reports a job failed by the stalled checker (more stalls than maxStalledCount) through `failed`.
  attach(worker: Worker): void {
    worker.on("failed", (job, error) => {
      if (job && isFinalFailure(job, error)) {
        this.record(job, error).catch((recordError: unknown) => {
          this.onRecordError(recordError, { queue: job.queueName, jobId: job.id ?? "unknown" });
        });
      }
    });
  }

  async record(job: Job, error: Error): Promise<void> {
    const jobId = job.id ?? "unknown";
    await this.queue.add(
      "dead",
      {
        queue: job.queueName,
        jobId,
        name: job.name,
        data: job.data,
        attemptsMade: job.attemptsMade,
        failedReason: error.message,
        failedAt: this.clock().toISOString(),
      },
      { jobId: `${job.queueName}-${jobId}-${String(job.finishedOn ?? job.attemptsMade)}` },
    );
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
