import { backfillJobs, backfillKindsOf, buildBackfillPlan, interleaveByAccount } from "./backfill-plan";
import { reportingDateOf } from "./reporting-time";

import type { SchedulerConfig } from "./config";
import type { JobSink } from "./pull-jobs";
import type { SchedulerStore } from "./types";

export interface BackfillDeps {
  store: SchedulerStore;
  sink: JobSink;
  config: SchedulerConfig;
  now: () => number;
}

export interface BackfillScope {
  adAccountId?: string;
  force?: boolean;
}

export interface BackfillReport {
  planned: number;
  completed: number;
  jobs: number;
}

// One pass of the backfill of newly connected Ad Accounts (spec 7.5b). It is the only thing that drives backfill, so a
// stop and a resume are the same pass:
//  1. plan every tracked Ad Account that has no plan yet for a kind (delivery, and delivery_country where the platform
//     has it): seed its window as pending Watermarks and record the plan in one transaction;
//  2. close the plans whose window has no pending or gap_retrying hour left;
//  3. push one job per unfinished day of the Ad Accounts whose credential is active, newest first and one account at a
//     time in turn, carrying only the hours that are still not ok.
// A revoked credential takes the account out of step 3, and its days stay pending. Once the credential is replaced the
// next pass finds the same unfinished days; finished days are never pushed again, and the seed insert never touches an
// existing row, so nothing is written twice.
export async function reconcileBackfill(deps: BackfillDeps, scope: BackfillScope = {}): Promise<BackfillReport> {
  const today = reportingDateOf(deps.now());
  const accounts = (await deps.store.trackedAccounts()).filter(
    (account) => scope.adAccountId === undefined || account.id === scope.adAccountId,
  );
  const planned = {
    delivery: await deps.store.plannedAccountIds("delivery"),
    delivery_country: await deps.store.plannedAccountIds("delivery_country"),
  };
  let plans = 0;
  for (const account of accounts) {
    for (const kind of backfillKindsOf(account)) {
      if (scope.force === true || !planned[kind].has(account.id)) {
        const plan = buildBackfillPlan(account, today, deps.config, kind);
        if (plan) {
          await deps.store.createBackfillPlan(plan);
          plans += 1;
        }
      }
    }
  }
  const completed = await deps.store.completeFinishedPlans();
  const days = await deps.store.openBackfillDays(scope.adAccountId);
  const jobs = backfillJobs(interleaveByAccount(days, deps.config.backfillDaysPerScan));
  if (jobs.length > 0) {
    await deps.sink.enqueue(jobs);
  }
  return { planned: plans, completed, jobs: jobs.length };
}
