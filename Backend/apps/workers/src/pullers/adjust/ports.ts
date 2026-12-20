import type { AdjustTokenMatch, UnmappedApp } from "./app-match";
import type { AdjustTrackedApp, CohortBatchPlan, PlannedPull } from "./plan";

export interface AdjustAppDirectory {
  trackedApps(): Promise<AdjustTrackedApp[]>;
}

// Where matched Adjust app tokens land: only Apps without a token are offered, so a manual token is never replaced.
export interface AdjustTokenStore {
  unmappedApps(): Promise<UnmappedApp[]>;
  heldTokens(): Promise<Set<string>>;
  saveMatches(matches: readonly AdjustTokenMatch[]): Promise<number>;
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

// App tokens with no by-country Cohort stored on any install day of the range: the apps whose backfill is still due.
export interface AdjustCountryCoverage {
  uncovered(appTokens: readonly string[], range: { from: string; to: string }): Promise<string[]>;
}

// App ids whose Adjust app token an admin just typed. Taking them clears them, so each is served by one tick.
export interface AdjustTokenSignal {
  take(): Promise<string[]>;
}
