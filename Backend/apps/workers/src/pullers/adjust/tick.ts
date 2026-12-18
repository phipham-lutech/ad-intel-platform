import {
  countryBackfillRange,
  planCohortMaturity,
  planCohortMaturityCountry,
  planCountryBackfill,
  planMmpHot,
  planMmpHotCountry,
  DEFAULT_COHORT_MAX_WINDOW_DAYS,
} from "./plan";

import type { AppSyncOutcome } from "./app-sync";
import type { AdjustTrackedApp, PlannedPull } from "./plan";
import type {
  AdjustAppDirectory,
  AdjustCountryCoverage,
  AdjustCredentialStore,
  BatchEnqueuer,
  PullEnqueuer,
} from "./ports";

export type TickOutcome =
  | { status: "planned"; apps: number; jobs: number; batchDate?: string }
  | { status: "skipped"; reason: "no-apps" | "no-credential" | "empty-window" | "already-planned" };

interface TickDeps {
  apps: AdjustAppDirectory;
  credentials: AdjustCredentialStore;
  // Gives Apps without an Adjust app token theirs before the tick reads the tracked Apps (see app-sync.ts).
  syncApps?: (apiToken: string) => Promise<AppSyncOutcome | undefined>;
  clock?: () => Date;
}

type TrackedOrSkipped = { apps: AdjustTrackedApp[]; matched: number } | { skipped: TickOutcome };

async function trackedAppsOf(deps: TickDeps): Promise<TrackedOrSkipped> {
  const apiToken = await deps.credentials.activeToken();
  if (apiToken === null) {
    return { skipped: { status: "skipped", reason: "no-credential" } };
  }
  const synced = await deps.syncApps?.(apiToken);
  const matched = synced?.status === "synced" ? synced.matched : 0;
  const apps = await deps.apps.trackedApps();
  return apps.length === 0 ? { skipped: { status: "skipped", reason: "no-apps" } } : { apps, matched };
}

export interface MmpHotTickDeps extends TickDeps {
  pulls: PullEnqueuer;
  // Runs Cohort Maturity now rather than at 02:00, so the older cohorts and the Evaluation of an App whose token was
  // just matched do not wait for the night.
  onTokensMatched?: () => Promise<void>;
}

export interface CohortMaturityTickDeps extends TickDeps {
  batches: BatchEnqueuer;
  // The by-country pulls: queued next to the batch, never inside it. Both or neither.
  pulls?: PullEnqueuer;
  countryCoverage?: AdjustCountryCoverage;
  // D_max: install days older than this many days are Finalized and not pulled again (spec 7.6).
  maxWindowDays?: number;
}

// Every 15 minutes: enqueue the T-7..T-0 pulls of every app with an Adjust token, and once an hour the same window by
// country. No event: Evaluation follows the Cohort Maturity batch, which a newly matched token also starts.
export function createMmpHotTick(deps: MmpHotTickDeps): () => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    const tracked = await trackedAppsOf(deps);
    if ("skipped" in tracked) {
      return tracked.skipped;
    }
    const { apps } = tracked;
    const now = clock();
    const pulls = [...planMmpHot(apps, now), ...planMmpHotCountry(apps, now)];
    await deps.pulls.enqueue(pulls);
    if (tracked.matched > 0) {
      await deps.onTokensMatched?.();
    }
    return { status: "planned", apps: apps.length, jobs: pulls.length };
  };
}

// T-8..D_max by country for every app, plus the one-off backfill of the older install days for apps that have none yet.
async function countryPulls(
  apps: readonly AdjustTrackedApp[],
  now: Date,
  maxWindowDays: number,
  coverage: AdjustCountryCoverage,
): Promise<PlannedPull[]> {
  const pulls = planCohortMaturityCountry(apps, now, maxWindowDays);
  const range = countryBackfillRange(now, maxWindowDays);
  if (range === null) {
    return pulls;
  }
  const missing = new Set(
    await coverage.uncovered(
      apps.map((app) => app.appToken),
      range,
    ),
  );
  return [
    ...pulls,
    ...planCountryBackfill(
      apps.filter((app) => missing.has(app.appToken)),
      range,
      now,
    ),
  ];
}

// 02:00 UTC+7: enqueue the T-8..D_max cohort pulls as one batch; once all of them settle the batch emits
// cohort.batch.completed (see batch-complete.ts).
export function createCohortMaturityTick(deps: CohortMaturityTickDeps): () => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    const tracked = await trackedAppsOf(deps);
    if ("skipped" in tracked) {
      return tracked.skipped;
    }
    const { apps } = tracked;
    const now = clock();
    const maxWindowDays = deps.maxWindowDays ?? DEFAULT_COHORT_MAX_WINDOW_DAYS;
    if (deps.pulls !== undefined && deps.countryCoverage !== undefined) {
      await deps.pulls.enqueue(await countryPulls(apps, now, maxWindowDays, deps.countryCoverage));
    }
    const plan = planCohortMaturity(apps, now, maxWindowDays);
    if (plan === null) {
      return { status: "skipped", reason: "empty-window" };
    }
    if ((await deps.batches.enqueue(plan)) === "exists") {
      return { status: "skipped", reason: "already-planned" };
    }
    return { status: "planned", apps: apps.length, jobs: plan.pulls.length, batchDate: plan.batchDate };
  };
}
