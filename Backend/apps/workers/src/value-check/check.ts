import { UnrecoverableError, type Processor } from "bullmq";
import { z } from "zod";

import { compareDay, isComparable, type Comparison } from "./compare";
import { ZoneClock } from "../pullers/google/reporting-window";
import { HOT_MAX_AGE_DAYS, STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";
import { deliveryJob, type JobSink, type PullJobSpec } from "../scheduler/pull-jobs";
import { reportingDateOf, shiftDate } from "../scheduler/reporting-time";

import type { ReadPlatform } from "./readers";
import type { PreviousCheck, ValueCheckStore } from "./store";
import type { QueueName } from "../runtime/queue-registry";
import type { QueueWorkerHandlers } from "../runtime/worker-runtime";
import type { SchedulerStore, TrackedAccount } from "../scheduler/types";

export const VALUE_CHECK_QUEUE = "delivery-value-check" satisfies QueueName;
export const RECHECK_JOB = "recheck";
// Long enough for the forced pull to run and for data-core to write it.
export const RECHECK_DELAY_MS = 75_000;

const HOUR_MS = 3_600_000;
// Per platform, so a slow one never holds the others and none sees a burst.
const CONCURRENCY = 4;
// A difference that a few forced pulls did not mend is not a missed update (a row the platform dropped, say). It stays
// flagged and is tried once an hour from then on.
const QUICK_REPAIRS = 3;
// The part of the interval a run may use. What it did not reach goes first in the next one.
const RUN_SHARE = 0.8;

export interface CheckTarget {
  account: TrackedAccount;
  date: string;
}

export interface RecheckTarget {
  adAccountId: string;
  date: string;
}

export interface ValueCheckDeps {
  accounts: Pick<SchedulerStore, "trackedAccounts">;
  store: ValueCheckStore;
  read: ReadPlatform;
  sink: JobSink;
  recheckLater(targets: readonly RecheckTarget[], delayMs: number): Promise<void>;
  everyMs: number;
  // The platforms checked once an hour rather than on every tick, to spare their daily quota.
  hourlyPlatforms: ReadonlySet<string>;
  now: () => number;
  warn: (message: string) => void;
}

export interface ValueCheckReport {
  matched: number;
  // Nothing to judge yet: no closed hour has landed.
  waiting: number;
  mismatched: string[];
  failed: string[];
  // Accounts the run had no time for.
  left: number;
  repairs: number;
}

const targetKey = (adAccountId: string, date: string): string => `${adAccountId}|${date}`;

function describe({ account, date }: CheckTarget, { platform, stored, mismatched }: Comparison): string {
  const parts = mismatched.map((metric) => `${metric} ${String(stored[metric])} stored, ${String(platform[metric])}`);
  return `${account.platform}/${account.externalId} ${date} (${parts.join("; ")} on the platform)`;
}

function mayRepair(previous: PreviousCheck | undefined, nowMs: number): boolean {
  if (previous?.repairedAtMs == null || previous.repairs < QUICK_REPAIRS) return true;
  return nowMs - previous.repairedAtMs >= HOUR_MS;
}

// A pull of the whole day that is published even when its payload is the one already ingested: the numbers in the
// database are wrong, so the digest of the last payload proves nothing.
export function repairJob({ account, date }: CheckTarget, today: string): PullJobSpec {
  const recent = date >= shiftDate(today, -HOT_MAX_AGE_DAYS);
  const queue = date === today ? "delivery-today" : recent ? "delivery-hot" : "delivery-stabilize";
  const job = deliveryJob(queue, recent ? "hot" : "stabilization", account, date, { scope: "value-check" });
  return { ...job, data: { ...job.data, force: true }, priority: 1 };
}

async function runChecks(
  deps: ValueCheckDeps,
  targets: readonly CheckTarget[],
  previous: ReadonlyMap<string, PreviousCheck>,
  options: { repair: boolean },
): Promise<ValueCheckReport> {
  const deadline = deps.now() + deps.everyMs * RUN_SHARE;
  const report: ValueCheckReport = { matched: 0, waiting: 0, mismatched: [], failed: [], left: 0, repairs: 0 };
  const repaired: RecheckTarget[] = [];

  const checkOne = async (target: CheckTarget): Promise<void> => {
    const { account, date } = target;
    const day = await deps.store.day(account.id, date);
    const zone = day === null ? null : new ZoneClock(day.timezone);
    if (day === null || zone === null || !isComparable(date, zone, day.hours)) {
      report.waiting += 1;
      return;
    }
    const comparison = compareDay(date, zone, day.hours, await deps.read(account, date));
    if (comparison === null) {
      report.waiting += 1;
      return;
    }
    const checkedAtMs = deps.now();
    const base = { adAccountId: account.id, date, checkedAtMs, comparison };
    if (comparison.mismatched.length === 0) {
      report.matched += 1;
      await deps.store.record({ ...base, repairs: 0, repairedAtMs: null });
      return;
    }
    report.mismatched.push(describe(target, comparison));
    const before = previous.get(targetKey(account.id, date));
    const repair = options.repair && mayRepair(before, checkedAtMs);
    // Written before the repair, so readers are warned while the numbers are still wrong.
    await deps.store.record({
      ...base,
      repairs: (before?.repairs ?? 0) + (repair ? 1 : 0),
      repairedAtMs: repair ? checkedAtMs : (before?.repairedAtMs ?? null),
    });
    if (repair) {
      await deps.sink.enqueue([repairJob(target, reportingDateOf(checkedAtMs))]);
      repaired.push({ adAccountId: account.id, date });
    }
  };

  const lanes = new Map<string, CheckTarget[]>();
  for (const target of targets) {
    lanes.set(target.account.platform, [...(lanes.get(target.account.platform) ?? []), target]);
  }
  const work = async (lane: CheckTarget[]): Promise<void> => {
    for (let target = lane.shift(); target !== undefined; target = lane.shift()) {
      if (deps.now() >= deadline) {
        report.left += 1;
        continue;
      }
      try {
        await checkOne(target);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        report.failed.push(`${target.account.platform}/${target.account.externalId}: ${reason}`);
      }
    }
  };
  await Promise.all([...lanes.values()].flatMap((lane) => Array.from({ length: CONCURRENCY }, () => work(lane))));

  report.repairs = repaired.length;
  if (repaired.length > 0) {
    await deps.recheckLater(repaired, RECHECK_DELAY_MS);
  }
  if (report.failed.length > 0 || report.left > 0) {
    deps.warn(
      `could not check ${String(report.failed.length + report.left)} ad accounts against their platform` +
        (report.failed.length > 0 ? `: ${report.failed.slice(0, 20).join(", ")}` : ""),
    );
  }
  return report;
}

async function previousChecks(deps: ValueCheckDeps, today: string): Promise<Map<string, PreviousCheck>> {
  const checks = await deps.store.checks(shiftDate(today, -STABILIZATION_MAX_AGE_DAYS), today);
  return new Map(checks.map((check) => [targetKey(check.adAccountId, check.date), check]));
}

// A day that was just repaired is still checked on every tick. The half interval keeps an account whose last check
// ended a little into its tick from skipping to the tick after the hour.
function isDue(deps: ValueCheckDeps, platform: string, check: PreviousCheck | undefined, nowMs: number): boolean {
  if (check === undefined || !deps.hourlyPlatforms.has(platform)) return true;
  if (check.mismatched.length > 0 && check.repairs < QUICK_REPAIRS) return true;
  return nowMs - check.checkedAtMs >= HOUR_MS - deps.everyMs / 2;
}

// Compares today of every tracked Ad Account with the totals its platform reports, and queues a forced pull where they
// differ. An older day is checked again once an hour for as long as it is flagged, so the flag goes away when the later
// pulls of that day mended it.
export async function checkValues(deps: ValueCheckDeps): Promise<ValueCheckReport> {
  const nowMs = deps.now();
  const today = reportingDateOf(nowMs);
  const accounts = await deps.accounts.trackedAccounts();
  const previous = await previousChecks(deps, today);
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const checkedAt = (account: TrackedAccount): number => previous.get(targetKey(account.id, today))?.checkedAtMs ?? 0;
  const targets: CheckTarget[] = accounts
    .filter((account) => isDue(deps, account.platform, previous.get(targetKey(account.id, today)), nowMs))
    .toSorted((left, right) => checkedAt(left) - checkedAt(right))
    .map((account) => ({ account, date: today }));
  for (const check of previous.values()) {
    const account = byId.get(check.adAccountId);
    const due = check.mismatched.length > 0 && nowMs - check.checkedAtMs >= HOUR_MS;
    if (account !== undefined && due && check.date !== today) targets.push({ account, date: check.date });
  }
  return runChecks(deps, targets, previous, { repair: true });
}

// Looks once more after the forced pulls had time to land: a day that agrees now loses its flag, the rest are logged.
export async function recheckValues(
  deps: ValueCheckDeps,
  targets: readonly RecheckTarget[],
): Promise<ValueCheckReport> {
  const byId = new Map((await deps.accounts.trackedAccounts()).map((account) => [account.id, account]));
  const found = targets.flatMap(({ adAccountId, date }) => {
    const account = byId.get(adAccountId);
    return account === undefined ? [] : [{ account, date }];
  });
  const previous = await previousChecks(deps, reportingDateOf(deps.now()));
  const report = await runChecks(deps, found, previous, { repair: false });
  if (report.mismatched.length > 0) {
    deps.warn(
      `${String(report.mismatched.length)} ad account days still differ from their platform after a forced pull: ` +
        report.mismatched.join(", "),
    );
  }
  return report;
}

const recheckSchema = z.object({
  targets: z.array(z.object({ adAccountId: z.string().min(1), date: z.iso.date() })).min(1),
});

export function valueCheckHandlers(deps: ValueCheckDeps): QueueWorkerHandlers {
  const recheck: Processor = (job) => {
    const parsed = recheckSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid recheck job data: ${parsed.error.message}`);
    }
    return recheckValues(deps, parsed.data.targets);
  };
  return { tick: () => checkValues(deps), jobs: { [RECHECK_JOB]: recheck } };
}
