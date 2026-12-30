import { UnrecoverableError } from "bullmq";

import {
  checkValues,
  RECHECK_DELAY_MS,
  RECHECK_JOB,
  recheckValues,
  valueCheckHandlers,
  type RecheckTarget,
  type ValueCheckDeps,
} from "./check";
import { hourStartMs } from "../scheduler/reporting-time";

import type { PlatformHour, StoredHour } from "./compare";
import type { CheckRecord, PreviousCheck } from "./store";
import type { PullJobSpec } from "../scheduler/pull-jobs";
import type { TrackedAccount } from "../scheduler/types";

const TODAY = "2026-12-24";
const NOW = hourStartMs(TODAY, 9) + 18 * 60_000;
const HOUR_MS = 3_600_000;

const account = (id: string, platform = "meta"): TrackedAccount => ({
  id,
  platform,
  externalId: `ext-${id}`,
  credentialId: `credential-${id}`,
});

const landed = (spend: number): StoredHour[] => [
  { hour: 8, status: "ok", dayLevel: false, syncedAtMs: NOW - 60_000, spend, impressions: 100, clicks: 10 },
];

function setup(options: {
  accounts: TrackedAccount[];
  stored: Record<string, StoredHour[]>;
  platformSpend?: number;
  previous?: PreviousCheck[];
}) {
  const records: CheckRecord[] = [];
  const jobs: PullJobSpec[] = [];
  const rechecks: { targets: readonly RecheckTarget[]; delayMs: number }[] = [];
  const reads: string[] = [];
  const warnings: string[] = [];
  const deps: ValueCheckDeps = {
    accounts: { trackedAccounts: () => Promise.resolve(options.accounts) },
    store: {
      day: (id) => Promise.resolve({ timezone: "Asia/Ho_Chi_Minh", hours: options.stored[id] ?? [] }),
      checks: () => Promise.resolve(options.previous ?? []),
      record: (check) => {
        records.push(check);
        return Promise.resolve();
      },
    },
    read: ({ id }, date) => {
      reads.push(`${id} ${date}`);
      const hour: PlatformHour = {
        localDate: date,
        startsMs: [hourStartMs(date, 8)],
        spend: options.platformSpend ?? 50,
        impressions: 100,
        clicks: 10,
      };
      return Promise.resolve([hour]);
    },
    sink: {
      enqueue: (specs) => {
        jobs.push(...specs);
        return Promise.resolve();
      },
    },
    recheckLater: (targets, delayMs) => {
      rechecks.push({ targets, delayMs });
      return Promise.resolve();
    },
    everyMs: 15 * 60_000,
    hourlyPlatforms: new Set(["google"]),
    now: () => NOW,
    warn: (message) => warnings.push(message),
  };
  return { deps, records, jobs, rechecks, reads, warnings };
}

const flagged = (extra: Partial<PreviousCheck> = {}): PreviousCheck => ({
  adAccountId: "a",
  date: TODAY,
  checkedAtMs: NOW - 15 * 60_000,
  mismatched: ["spend"],
  repairs: 1,
  repairedAtMs: NOW - 15 * 60_000,
  ...extra,
});

describe("checkValues", () => {
  it("records a day that agrees and pulls nothing", async () => {
    const { deps, records, jobs, rechecks } = setup({ accounts: [account("a")], stored: { a: landed(50) } });
    expect(await checkValues(deps)).toMatchObject({ matched: 1, mismatched: [], repairs: 0 });
    expect(records).toMatchObject([{ adAccountId: "a", date: TODAY, comparison: { mismatched: [] }, repairs: 0 }]);
    expect([jobs, rechecks]).toEqual([[], []]);
  });

  it("flags a day that differs, forces a pull and looks again later", async () => {
    const { deps, records, jobs, rechecks } = setup({ accounts: [account("a")], stored: { a: landed(20) } });
    const report = await checkValues(deps);
    expect(report.mismatched).toEqual([`meta/ext-a ${TODAY} (spend 20 stored, 50 on the platform)`]);
    expect(records).toMatchObject([{ comparison: { mismatched: ["spend"] }, repairs: 1, repairedAtMs: NOW }]);
    expect(jobs).toMatchObject([
      { queue: "delivery-today", data: { accountId: "ext-a", date: TODAY, granularity: "hourly", force: true } },
    ]);
    expect(rechecks).toEqual([{ targets: [{ adAccountId: "a", date: TODAY }], delayMs: RECHECK_DELAY_MS }]);
  });

  it("does not spend a call on an account with nothing landed yet", async () => {
    const { deps, reads, records } = setup({ accounts: [account("a")], stored: {} });
    expect(await checkValues(deps)).toMatchObject({ waiting: 1 });
    expect([reads, records]).toEqual([[], []]);
  });

  it("slows down to one forced pull an hour when three did not help", async () => {
    const stuck = flagged({ repairs: 3 });
    const base = { accounts: [account("a")], stored: { a: landed(20) } };
    const early = setup({ ...base, previous: [stuck] });
    await checkValues(early.deps);
    expect(early.jobs).toEqual([]);
    expect(early.records).toMatchObject([{ repairs: 3, repairedAtMs: stuck.repairedAtMs }]);
    const later = setup({ ...base, previous: [{ ...stuck, repairedAtMs: NOW - HOUR_MS }] });
    await checkValues(later.deps);
    expect(later.jobs).toHaveLength(1);
  });

  it("checks a platform short of daily quota once an hour, and the others on every tick", async () => {
    const minutes = (ago: number, extra: Partial<PreviousCheck> = {}) =>
      flagged({ checkedAtMs: NOW - ago * 60_000, mismatched: [], repairs: 0, ...extra });
    const readsAfter = async (previous: PreviousCheck[], platform = "google") => {
      const { deps, reads } = setup({ accounts: [account("a", platform)], stored: { a: landed(50) }, previous });
      await checkValues(deps);
      return reads.length;
    };
    expect(await readsAfter([])).toBe(1);
    expect(await readsAfter([minutes(45)])).toBe(0);
    expect(await readsAfter([minutes(45)], "meta")).toBe(1);
    // The check of an hour ago ended a little after its tick began.
    expect(await readsAfter([minutes(58)])).toBe(1);
    expect(await readsAfter([minutes(15, { mismatched: ["spend"], repairs: 1 })])).toBe(1);
    expect(await readsAfter([minutes(15, { mismatched: ["spend"], repairs: 3 })])).toBe(0);
  });

  it("checks an older flagged day once an hour", async () => {
    const older = flagged({ date: "2026-12-22", checkedAtMs: NOW - HOUR_MS });
    const recent = flagged({ date: "2026-12-21" });
    const fine = flagged({ date: "2026-12-20", checkedAtMs: NOW - 5 * HOUR_MS, mismatched: [] });
    const { deps, reads } = setup({
      accounts: [account("a")],
      stored: { a: landed(50).map((hour) => ({ ...hour, syncedAtMs: NOW })) },
      previous: [older, recent, fine],
    });
    await checkValues(deps);
    expect(reads.toSorted()).toEqual(["a 2026-12-22", `a ${TODAY}`]);
  });

  it("goes on with the other accounts when one cannot be read", async () => {
    const { deps, records, warnings } = setup({
      accounts: [account("a"), account("b", "tiktok")],
      stored: { a: landed(50), b: landed(50) },
    });
    const { read } = deps;
    deps.read = (target, date) => (target.id === "a" ? Promise.reject(new Error("token gone")) : read(target, date));
    expect(await checkValues(deps)).toMatchObject({ matched: 1, failed: ["meta/ext-a: token gone"] });
    expect(records.map(({ adAccountId }) => adAccountId)).toEqual(["b"]);
    expect(warnings).toHaveLength(1);
  });

  it("starts with the account checked longest ago and stops when the time is up", async () => {
    const accounts = ["a", "b", "c", "d", "e"].map((id) => account(id));
    const stored = Object.fromEntries(accounts.map(({ id }) => [id, landed(50)]));
    const previous = accounts.map(({ id }, index) =>
      flagged({ adAccountId: id, mismatched: [], checkedAtMs: NOW - index * 60_000 }),
    );
    const { deps, reads } = setup({ accounts, stored, previous });
    const { read } = deps;
    let now = NOW;
    deps.now = () => now;
    deps.read = async (target, date) => {
      const hours = await read(target, date);
      now = NOW + 14 * 60_000;
      return hours;
    };
    expect(await checkValues(deps)).toMatchObject({ matched: 4, left: 1 });
    expect(reads.map((entry) => entry.slice(0, 1)).toSorted()).toEqual(["b", "c", "d", "e"]);
  });
});

describe("recheckValues", () => {
  const targets = [{ adAccountId: "a", date: TODAY }];

  it("clears the flag of a day that agrees now", async () => {
    const { deps, records, warnings } = setup({
      accounts: [account("a")],
      stored: { a: landed(50) },
      previous: [flagged()],
    });
    await recheckValues(deps, targets);
    expect(records).toMatchObject([{ comparison: { mismatched: [] }, repairs: 0, repairedAtMs: null }]);
    expect(warnings).toEqual([]);
  });

  it("keeps the flag and warns when it still differs, without another pull", async () => {
    const { deps, records, jobs, warnings } = setup({
      accounts: [account("a")],
      stored: { a: landed(20) },
      previous: [flagged()],
    });
    await recheckValues(deps, targets);
    expect(records).toMatchObject([{ comparison: { mismatched: ["spend"] }, repairs: 1 }]);
    expect(jobs).toEqual([]);
    expect(warnings[0]).toContain("still differ from their platform");
  });

  it("refuses job data it cannot read", () => {
    const { deps } = setup({ accounts: [], stored: {} });
    const handler = valueCheckHandlers(deps).jobs?.[RECHECK_JOB];
    const job = { data: { targets: [] } } as unknown as Parameters<NonNullable<typeof handler>>[0];
    expect(() => handler?.(job, "token")).toThrow(UnrecoverableError);
  });
});
