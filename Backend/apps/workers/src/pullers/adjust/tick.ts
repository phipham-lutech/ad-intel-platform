import {
  countryBackfillRange,
  planCohortMaturity,
  planCohortMaturityCountry,
  planCountryBackfill,
  planMmpHot,
  planMmpToday,
  DEFAULT_COHORT_MAX_WINDOW_DAYS,
} from "./plan";
import { scheduledAtOf, type ScheduledTickJob } from "../../runtime/scheduled-at";

import type { AppSyncOutcome } from "./app-sync";
import type { AdjustTrackedApp, CohortBatchPlan, PlannedPull } from "./plan";
import type {
  AdjustAppDirectory,
  AdjustCountryCoverage,
  AdjustCredentialStore,
  AdjustTokenSignal,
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

export interface MmpTodayTickDeps extends TickDeps {
  pulls: PullEnqueuer;
  // Apps whose token an admin typed since the last tick; they get their older cohorts like a matched token does.
  pendingTokens?: AdjustTokenSignal;
  // Runs Cohort Maturity now rather than at 02:00, so the older cohorts and the Evaluation of an App whose token was
  // just matched do not wait for the night. `appIds` are the Apps typed by hand; empty when the worker matched them.
  onTokensMatched?: (appIds: readonly string[]) => Promise<void>;
}

export interface CohortMaturityTickDeps extends TickDeps {
  batches: BatchEnqueuer;
  // The by-country pulls: queued next to the batch, never inside it. Both or neither.
  pulls?: PullEnqueuer;
  countryCoverage?: AdjustCountryCoverage;
  // D_max: install days older than this many days are Finalized and not pulled again (spec 7.6).
  maxWindowDays?: number;
}

export interface MmpHotTickDeps {
  apps: AdjustAppDirectory;
  credentials: AdjustCredentialStore;
  pulls: PullEnqueuer;
  clock?: () => Date;
}

// Every 15 minutes: enqueue today's cohort of every app with an Adjust token, in total and by country, then the total
// of T-7..T-1 on the first tick of an hour (of the slot the tick was scheduled for, see scheduledAtOf). Token matching
// lives here, on the 15 minute queue, so a new token starts Cohort Maturity within a quarter of an hour. No event:
// Evaluation follows the Cohort Maturity batch, which a newly matched token also starts.
export function createMmpTodayTick(deps: MmpTodayTickDeps): (job?: ScheduledTickJob) => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async (job) => {
    const tracked = await trackedAppsOf(deps);
    if ("skipped" in tracked) {
      return tracked.skipped;
    }
    const { apps } = tracked;
    const now = clock();
    const pulls = planMmpToday(apps, now, new Date(scheduledAtOf(job, now.getTime())));
    await deps.pulls.enqueue(pulls);
    const typed = [...new Set((await deps.pendingTokens?.take()) ?? [])];
    if (tracked.matched > 0 || typed.length > 0) {
      await deps.onTokensMatched?.(typed);
    }
    return { status: "planned", apps: apps.length, jobs: pulls.length };
  };
}

// Once an hour: SKAN and the cohort by country of T-7..T-0. It does not match tokens: mmp-today already does, every 15
// minutes, and two ticks matching at once would only race on the same Apps.
export function createMmpHotTick(deps: MmpHotTickDeps): () => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    const tracked = await trackedAppsOf({ apps: deps.apps, credentials: deps.credentials });
    if ("skipped" in tracked) {
      return tracked.skipped;
    }
    const pulls = planMmpHot(tracked.apps, clock());
    await deps.pulls.enqueue(pulls);
    return { status: "planned", apps: tracked.apps.length, jobs: pulls.length };
  };
}

// A tick the api or mmp-today queued for some Apps only (their token was just typed or matched): the job names them.
function focusOf(data: unknown): Set<string> | null {
  const appIds = (data as { appIds?: unknown } | null | undefined)?.appIds;
  if (!Array.isArray(appIds)) {
    return null;
  }
  const ids = appIds.filter((id): id is string => typeof id === "string" && id.length > 0);
  return ids.length === 0 ? null : new Set(ids);
}

// The batch of the day belongs to the 02:00 tick and would answer "exists", so a batch for new tokens gets its own ids.
function ownBatchOf(plan: CohortBatchPlan, now: Date): CohortBatchPlan {
  const suffix = `-tokens-${String(now.getTime())}`;
  return {
    ...plan,
    parentJobId: `${plan.parentJobId}${suffix}`,
    pulls: plan.pulls.map((pull) => ({ ...pull, jobId: `${pull.jobId}${suffix}` })),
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
export function createCohortMaturityTick(
  deps: CohortMaturityTickDeps,
): (job?: { data?: unknown }) => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async (job) => {
    const tracked = await trackedAppsOf(deps);
    if ("skipped" in tracked) {
      return tracked.skipped;
    }
    const focus = focusOf(job?.data);
    const apps = focus === null ? tracked.apps : tracked.apps.filter((app) => focus.has(app.appId));
    if (apps.length === 0) {
      return { status: "skipped", reason: "no-apps" };
    }
    const now = clock();
    const maxWindowDays = deps.maxWindowDays ?? DEFAULT_COHORT_MAX_WINDOW_DAYS;
    if (deps.pulls !== undefined && deps.countryCoverage !== undefined) {
      await deps.pulls.enqueue(await countryPulls(apps, now, maxWindowDays, deps.countryCoverage));
    }
    const planned = planCohortMaturity(apps, now, maxWindowDays);
    if (planned === null) {
      return { status: "skipped", reason: "empty-window" };
    }
    const plan = focus === null ? planned : ownBatchOf(planned, now);
    if ((await deps.batches.enqueue(plan)) === "exists") {
      return { status: "skipped", reason: "already-planned" };
    }
    return { status: "planned", apps: apps.length, jobs: plan.pulls.length, batchDate: plan.batchDate };
  };
}
