import { GAP_WINDOW_DAYS, HOT_MAX_AGE_DAYS } from "./config";
import { deliveryJob, structureJob, type PullJobSpec } from "./pull-jobs";
import { shiftDate } from "./reporting-time";

import type { TrackedAccount } from "./types";

export type TierQueue = "delivery-hot" | "delivery-stabilize" | "structure-sync";

export function planTierJobs(queue: TierQueue, accounts: readonly TrackedAccount[], today: string): PullJobSpec[] {
  const jobs: PullJobSpec[] = [];
  for (const account of accounts) {
    if (queue === "structure-sync") {
      jobs.push(structureJob(account, today));
    } else if (queue === "delivery-hot") {
      for (let age = 0; age <= HOT_MAX_AGE_DAYS; age += 1) {
        jobs.push(deliveryJob(queue, "hot", account, shiftDate(today, -age)));
      }
    } else {
      for (let age = HOT_MAX_AGE_DAYS + 1; age <= GAP_WINDOW_DAYS; age += 1) {
        jobs.push(deliveryJob(queue, "stabilization", account, shiftDate(today, -age)));
      }
    }
  }
  return jobs;
}
