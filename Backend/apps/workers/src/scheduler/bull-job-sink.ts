import { PULL_JOB_NAME } from "../runtime/pull-processor";

import type { JobSink, PullJobSpec } from "./pull-jobs";
import type { QueueName } from "../runtime/queue-registry";
import type { Queue } from "bullmq";

// Adds the pull jobs to their BullMQ queues. The dedupe id keeps one waiting, delayed or active job per pull: a scan
// that finds the previous job still in the queue does not stack another one, and the id is free again as soon as the
// job completes or fails.
export class BullJobSink implements JobSink {
  constructor(private readonly queueOf: (name: QueueName) => Pick<Queue, "addBulk">) {}

  async enqueue(jobs: readonly PullJobSpec[]): Promise<void> {
    const byQueue = new Map<QueueName, PullJobSpec[]>();
    for (const job of jobs) {
      byQueue.set(job.queue, [...(byQueue.get(job.queue) ?? []), job]);
    }
    for (const [name, specs] of byQueue) {
      await this.queueOf(name).addBulk(
        specs.map((spec) => ({
          name: PULL_JOB_NAME,
          data: spec.data,
          opts: {
            deduplication: { id: spec.dedupeId },
            ...(spec.priority === undefined ? {} : { priority: spec.priority }),
          },
        })),
      );
    }
  }
}
