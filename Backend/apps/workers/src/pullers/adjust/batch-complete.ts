import { UnrecoverableError, type Job } from "bullmq";
import { z } from "zod";

import { isIsoDay } from "./dates";

import type { CohortBatchEvents, CohortBatchPublishStatus } from "./ports";

const day = z.string().refine(isIsoDay);

const batchDataSchema = z.object({
  batch: z.literal("cohort_maturity"),
  batchDate: day,
  installDates: z.object({ from: day, to: day }),
  apps: z.array(z.object({ appId: z.string().min(1), appToken: z.string().min(1) })),
});

// What the pull processor returns for a pull that ran: `{ status: "done", value }`. A pull reads a group of apps and
// names the ones it refreshed; one that ran before app groups named its single app as `appToken`.
const pullOutcomeSchema = z.object({
  status: z.literal("done"),
  value: z.union([z.object({ appTokens: z.array(z.string()) }), z.object({ appToken: z.string() })]),
});

export interface BatchCompleteOutcome {
  status: CohortBatchPublishStatus | "no-apps-refreshed";
  apps: number;
  missing: number;
}

// Runs once every pull of the 02:00 batch has settled (BullMQ flow parent; a child that failed for good is ignored, not
// waited for). It reports the apps whose pull finished. Running it again for the same day publishes nothing: the events
// publisher keeps one entry per batch and day.
export function createBatchCompleteHandler(deps: {
  events: CohortBatchEvents;
}): (job: Job) => Promise<BatchCompleteOutcome> {
  return async (job) => {
    const parsed = batchDataSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid cohort batch job: ${parsed.error.message}`);
    }
    const batch = parsed.data;
    const results = Object.values(await job.getChildrenValues());
    const finished = new Set(
      results.flatMap((result) => {
        const outcome = pullOutcomeSchema.safeParse(result);
        if (!outcome.success) {
          return [];
        }
        const { value } = outcome.data;
        return "appTokens" in value ? value.appTokens : [value.appToken];
      }),
    );
    const refreshed = batch.apps.filter((app) => finished.has(app.appToken));
    const missing = batch.apps.length - refreshed.length;
    if (refreshed.length === 0) {
      return { status: "no-apps-refreshed", apps: 0, missing };
    }
    const status = await deps.events.publishCompleted({
      batch: batch.batch,
      batchDate: batch.batchDate,
      installDates: batch.installDates,
      appIds: refreshed.map((app) => app.appId),
    });
    return { status, apps: refreshed.length, missing };
  };
}
