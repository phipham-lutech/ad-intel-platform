import type { AdjustTrackedApp, CohortBatchPlan, PlannedPull } from "./plan";

export interface AdjustAppDirectory {
  trackedApps(): Promise<AdjustTrackedApp[]>;
}

export interface AdjustCredentialStore {
  activeToken(): Promise<string | null>;
  markRejected(reason: string): Promise<void>;
}

export interface CohortBatchNotice {
  batch: "cohort_maturity";
  batchDate: string;
  installDates: { from: string; to: string };
  appIds: string[];
}

export type CohortBatchPublishStatus = "published" | "duplicate";

export interface CohortBatchEvents {
  publishCompleted(notice: CohortBatchNotice): Promise<CohortBatchPublishStatus>;
}

export interface PullEnqueuer {
  enqueue(pulls: readonly PlannedPull[]): Promise<void>;
}

export interface BatchEnqueuer {
  enqueue(plan: CohortBatchPlan): Promise<"created" | "exists">;
}
