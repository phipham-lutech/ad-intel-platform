import { planCohortMaturity, planMmpHot, DEFAULT_COHORT_MAX_WINDOW_DAYS } from "./plan";

import type { AdjustAppDirectory, AdjustCredentialStore, BatchEnqueuer, PullEnqueuer } from "./ports";

export type TickOutcome =
  | { status: "planned"; apps: number; jobs: number; batchDate?: string }
  | { status: "skipped"; reason: "no-apps" | "no-credential" | "empty-window" | "already-planned" };

interface TickDeps {
  apps: AdjustAppDirectory;
  credentials: AdjustCredentialStore;
  clock?: () => Date;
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
    const apps = await deps.apps.trackedApps();
    if (apps.length === 0) {
      return { status: "skipped", reason: "no-apps" };
    }
    if ((await deps.credentials.activeToken()) === null) {
      return { status: "skipped", reason: "no-credential" };
    }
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
    const apps = await deps.apps.trackedApps();
    if (apps.length === 0) {
      return { status: "skipped", reason: "no-apps" };
    }
    if ((await deps.credentials.activeToken()) === null) {
      return { status: "skipped", reason: "no-credential" };
    }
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
