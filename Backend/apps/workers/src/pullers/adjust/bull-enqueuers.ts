import { COHORT_BATCH_JOB_NAME, type CohortBatchPlan, type PlannedPull } from "./plan";
import { PULL_JOB_NAME } from "../../runtime";

import type { BatchEnqueuer, PullEnqueuer } from "./ports";
import type { FlowProducer, Queue } from "bullmq";

// Job ids come from the plan: adding a pull that already exists is a no-op, which is what keeps a repeated tick from
// pulling twice.
export class BullPullEnqueuer implements PullEnqueuer {
  constructor(private readonly queue: Queue) {}

  async enqueue(pulls: readonly PlannedPull[]): Promise<void> {
    if (pulls.length === 0) {
      return;
    }
    await this.queue.addBulk(
      pulls.map((pull) => ({ name: PULL_JOB_NAME, data: pull.data, opts: { jobId: pull.jobId } })),
    );
  }
}

// The batch is a BullMQ flow: the pulls are children of a completion job that BullMQ only releases once every child has
// settled. A child that fails for good is ignored (ignoreDependencyOnFailure) so one broken app cannot hold the batch.
export class BullBatchEnqueuer implements BatchEnqueuer {
  constructor(
    private readonly flow: FlowProducer,
    private readonly queue: Queue,
  ) {}

  async enqueue(plan: CohortBatchPlan): Promise<"created" | "exists"> {
    if ((await this.queue.getJob(plan.parentJobId)) !== undefined) {
      return "exists";
    }
    const queueName = this.queue.name;
    await this.flow.add(
      {
        name: COHORT_BATCH_JOB_NAME,
        queueName,
        data: { batch: plan.batch, batchDate: plan.batchDate, installDates: plan.installDates, apps: plan.apps },
        opts: { jobId: plan.parentJobId },
        children: plan.pulls.map((pull) => ({
          name: PULL_JOB_NAME,
          queueName,
          data: pull.data,
          opts: { jobId: pull.jobId, ignoreDependencyOnFailure: true },
        })),
      },
      { queuesOptions: { [queueName]: { defaultJobOptions: this.queue.defaultJobOptions } } },
    );
    return "created";
  }
}
