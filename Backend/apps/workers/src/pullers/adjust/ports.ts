import type { AdjustTrackedApp, CohortBatchPlan, PlannedPull } from "./plan";
import type { AdjustTokenMatch, UnmappedApp } from "@adintel/platform-clients";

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

// App tokens Adjust refused on their own while the rest of their group was read. A remembered app is left out of its
// group until the memory expires, so an app that stays refused does not cost a split of its group on every run. The
// memory belongs to the credential that saw the refusal (`credentialKey`): a new API token may read the app again.
export interface AdjustRefusedApps {
  refused(credentialKey: string, appTokens: readonly string[]): Promise<Set<string>>;
  remember(credentialKey: string, appTokens: readonly string[]): Promise<void>;
}

// The app tokens the Adjust API token can read, as filters_data lists them. A group call does not say when it holds an
// app the token cannot read: Adjust answers 200 and the app's rows are simply missing. So the group is checked against
// this list before the call. The list belongs to the credential (`credentialKey`): a new API token may see other apps.
export interface AdjustVisibleApps {
  // The cached list, however old within its lifetime.
  visible(credentialKey: string, apiToken: string): Promise<Set<string>>;
  // A list young enough to tell whether an app the group call returned no rows for is still readable: the cached list
  // while it is under the minimum age, otherwise a new listing.
  fresh(credentialKey: string, apiToken: string): Promise<Set<string>>;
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
