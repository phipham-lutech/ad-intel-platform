import { planCohortMaturity, planMmpHot, DEFAULT_COHORT_MAX_WINDOW_DAYS } from "./plan";

import type { AdjustTrackedApp } from "./plan";
import type { AdjustAppDirectory, AdjustCredentialStore, BatchEnqueuer, PullEnqueuer } from "./ports";

export type TickOutcome =
  | { status: "planned"; apps: number; jobs: number; batchDate?: string }
  | { status: "skipped"; reason: "no-apps" | "no-credential" | "empty-window" | "already-planned" };

interface TickDeps {
  apps: AdjustAppDirectory;
  credentials: AdjustCredentialStore;
  // Gives Apps without an Adjust app token theirs before the tick reads the tracked Apps (see app-sync.ts).
  syncApps?: (apiToken: string) => Promise<unknown>;
  clock?: () => Date;
}

type TrackedOrSkipped = { apps: AdjustTrackedApp[] } | { skipped: TickOutcome };

async function trackedAppsOf(deps: TickDeps): Promise<TrackedOrSkipped> {
  const apiToken = await deps.credentials.activeToken();
  if (apiToken === null) {
    return { skipped: { status: "skipped", reason: "no-credential" } };
  }
  await deps.syncApps?.(apiToken);
  const apps = await deps.apps.trackedApps();
  return apps.length === 0 ? { skipped: { status: "skipped", reason: "no-apps" } } : { apps };
}

export interface MmpHotTickDeps extends TickDeps {
  pulls: PullEnqueuer;
}

export interface CohortMaturityTickDeps extends TickDeps {
  batches: BatchEnqueuer;
  // D_max: install days older than this many days are Finalized and not pulled again (spec 7.6).
  maxWindowDays?: number;
}

// Hourly: enqueue the T-7..T-0 pulls of every app with an Adjust token. No event: Evaluation follows the 02:00 batch.
export function createMmpHotTick(deps: MmpHotTickDeps): () => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    const tracked = await trackedAppsOf(deps);
    if ("skipped" in tracked) {
      return tracked.skipped;
    }
    const { apps } = tracked;
    const pulls = planMmpHot(apps, clock());
    await deps.pulls.enqueue(pulls);
    return { status: "planned", apps: apps.length, jobs: pulls.length };
  };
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
    const plan = planCohortMaturity(apps, clock(), deps.maxWindowDays ?? DEFAULT_COHORT_MAX_WINDOW_DAYS);
    if (plan === null) {
      return { status: "skipped", reason: "empty-window" };
    }
    if ((await deps.batches.enqueue(plan)) === "exists") {
      return { status: "skipped", reason: "already-planned" };
    }
    return { status: "planned", apps: apps.length, jobs: plan.pulls.length, batchDate: plan.batchDate };
  };
}
