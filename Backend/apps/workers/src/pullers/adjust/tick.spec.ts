import { groupAccountId, type AdjustTrackedApp } from "./plan";
import { ANDROID_APP_ID, ANDROID_TOKEN, IOS_APP_ID, IOS_TOKEN } from "./testing/fixtures";
import {
  MemoryApps,
  MemoryCountryCoverage,
  MemoryCredentials,
  MemoryTokenSignal,
  RecordingBatchEnqueuer,
  RecordingPullEnqueuer,
} from "./testing/support";
import { createCohortMaturityTick, createMmpHotTick, createMmpTodayTick } from "./tick";

const APPS: AdjustTrackedApp[] = [
  { appId: ANDROID_APP_ID, appToken: ANDROID_TOKEN, os: "android" },
  { appId: IOS_APP_ID, appToken: IOS_TOKEN, os: "ios" },
];
const NOW = new Date("2026-12-12T19:00:00Z");

describe("createMmpTodayTick", () => {
  it("enqueues today in total and by country, then the cohort of T-7..T-1, on the first tick of an hour", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      pulls,
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(pulls.enqueued).toHaveLength(1);
    expect(pulls.enqueued[0]?.map((pull) => [pull.data.kind, pull.data.accountIds])).toEqual([
      ["cohort", [ANDROID_TOKEN, IOS_TOKEN].sort()],
      ["cohort_country", [ANDROID_TOKEN, IOS_TOKEN].sort()],
      ["cohort", [ANDROID_TOKEN, IOS_TOKEN].sort()],
    ]);
    expect(pulls.enqueued[0]?.map((pull) => [pull.data.fromDate, pull.data.date])).toEqual([
      ["2026-12-13", "2026-12-13"],
      ["2026-12-13", "2026-12-13"],
      ["2026-12-06", "2026-12-12"],
    ]);
  });

  it("enqueues today's cohort only on the other ticks of the hour", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      pulls,
      clock: () => new Date(NOW.getTime() + 15 * 60_000),
    });
    await tick();
    expect(pulls.enqueued[0]?.map((pull) => pull.data.fromDate)).toEqual(["2026-12-13", "2026-12-13"]);
  });

  it("reads T-7..T-1 when the tick scheduled on the hour runs late, today only for a tick added by hand", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      pulls,
      clock: () => new Date(NOW.getTime() + 17 * 60_000),
    });
    await tick({ id: `repeat:mmp-today-schedule:${String(NOW.getTime())}`, repeatJobKey: "mmp-today-schedule" });
    await tick({ id: "by-hand" });
    expect(pulls.enqueued.map((batch) => batch.at(-1)?.data.fromDate)).toEqual(["2026-12-06", "2026-12-13"]);
  });

  it("does nothing when no app has an Adjust token", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpTodayTick({ apps: new MemoryApps([]), credentials: new MemoryCredentials(), pulls });
    expect(await tick()).toEqual({ status: "skipped", reason: "no-apps" });
    expect(pulls.enqueued).toEqual([]);
  });

  it("lets Apps without a token match theirs before it reads the tracked Apps", async () => {
    const pulls = new RecordingPullEnqueuer();
    const apps = new MemoryApps([]);
    const synced: string[] = [];
    const tick = createMmpTodayTick({
      apps,
      credentials: new MemoryCredentials("api-token"),
      pulls,
      syncApps: (apiToken) => {
        synced.push(apiToken);
        apps.apps = APPS;
        return Promise.resolve(undefined);
      },
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(synced).toEqual(["api-token"]);
  });

  it("starts Cohort Maturity once its pulls are queued when the token matching found a new token", async () => {
    const order: string[] = [];
    const pulls = { enqueue: () => Promise.resolve(void order.push("pulls")) };
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials("api-token"),
      pulls,
      syncApps: () => Promise.resolve({ status: "synced", matched: 1, ambiguous: 0, missing: 0 }),
      onTokensMatched: () => Promise.resolve(void order.push("cohort-maturity")),
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(order).toEqual(["pulls", "cohort-maturity"]);
  });

  it("starts Cohort Maturity for the Apps an admin typed a token for, and serves each signal once", async () => {
    const onTokensMatched = jest.fn<Promise<void>, [readonly string[]]>(() => Promise.resolve());
    const signal = new MemoryTokenSignal([IOS_APP_ID, IOS_APP_ID]);
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials("api-token"),
      pulls: new RecordingPullEnqueuer(),
      pendingTokens: signal,
      onTokensMatched,
      clock: () => NOW,
    });
    await tick();
    await tick();
    expect(onTokensMatched).toHaveBeenCalledTimes(1);
    expect(onTokensMatched).toHaveBeenCalledWith([IOS_APP_ID]);
  });

  it("keeps the signal while there is no Adjust credential", async () => {
    const signal = new MemoryTokenSignal([IOS_APP_ID]);
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(null),
      pulls: new RecordingPullEnqueuer(),
      pendingTokens: signal,
      clock: () => NOW,
    });
    await tick();
    expect(signal.pending).toEqual([IOS_APP_ID]);
  });

  it("leaves Cohort Maturity to 02:00 when no new token was matched", async () => {
    const outcomes = [
      { status: "synced", matched: 0, ambiguous: 1, missing: 0 },
      { status: "skipped", reason: "all-mapped" },
      { status: "failed", reason: "unauthorized" },
    ] as const;
    for (const outcome of outcomes) {
      const onTokensMatched = jest.fn(() => Promise.resolve());
      const tick = createMmpTodayTick({
        apps: new MemoryApps(APPS),
        credentials: new MemoryCredentials("api-token"),
        pulls: new RecordingPullEnqueuer(),
        syncApps: () => Promise.resolve(outcome),
        onTokensMatched,
        clock: () => NOW,
      });
      await tick();
      expect(onTokensMatched).not.toHaveBeenCalled();
    }
  });

  it("does not match tokens without an Adjust credential", async () => {
    const syncApps = jest.fn(() => Promise.resolve(undefined));
    const tick = createMmpTodayTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(null),
      pulls: new RecordingPullEnqueuer(),
      syncApps,
    });
    expect(await tick()).toEqual({ status: "skipped", reason: "no-credential" });
    expect(syncApps).not.toHaveBeenCalled();
  });

  it("does nothing while the Adjust credential is missing or marked as failed", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpTodayTick({ apps: new MemoryApps(APPS), credentials: new MemoryCredentials(null), pulls });
    expect(await tick()).toEqual({ status: "skipped", reason: "no-credential" });
    expect(pulls.enqueued).toEqual([]);
  });
});

describe("createMmpHotTick", () => {
  it("enqueues SKAN and the by-country pulls, and never matches tokens", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpHotTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials("api-token"),
      pulls,
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(pulls.enqueued[0]?.map((pull) => pull.data.kind)).toEqual(["skan", "cohort_country", "cohort_country"]);
  });

  it("does nothing without apps or without an Adjust credential", async () => {
    const pulls = new RecordingPullEnqueuer();
    const make = (apps: AdjustTrackedApp[], token: string | null) =>
      createMmpHotTick({ apps: new MemoryApps(apps), credentials: new MemoryCredentials(token), pulls });
    expect(await make([], "t")()).toEqual({ status: "skipped", reason: "no-apps" });
    expect(await make(APPS, null)()).toEqual({ status: "skipped", reason: "no-credential" });
    expect(pulls.enqueued).toEqual([]);
  });
});

describe("createCohortMaturityTick", () => {
  it("enqueues one batch with a cohort pull per app for the 53 days of T-8..D_max, listing every app", async () => {
    const batches = new RecordingBatchEnqueuer();
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches,
      maxWindowDays: 60,
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 2, batchDate: "2026-12-13" });
    const plan = batches.plans[0];
    expect(plan?.installDates).toEqual({ from: "2026-10-14", to: "2026-12-05" });
    expect(plan?.pulls.map((pull) => pull.data.accountIds)).toEqual([[ANDROID_TOKEN], [IOS_TOKEN]]);
    expect(plan?.apps.map((app) => app.appToken)).toEqual([ANDROID_TOKEN, IOS_TOKEN]);
  });

  it("uses 60 days as D_max when none is configured", async () => {
    const batches = new RecordingBatchEnqueuer();
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches,
      clock: () => NOW,
    });
    await tick();
    expect(batches.plans[0]?.installDates.from).toBe("2026-10-14");
  });

  it("a second tick on the same day plans nothing new", async () => {
    const batches = new RecordingBatchEnqueuer();
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches,
      clock: () => NOW,
    });
    await tick();
    expect(await tick()).toEqual({ status: "skipped", reason: "already-planned" });
    expect(batches.plans).toHaveLength(1);
  });

  it("does nothing without apps, without a credential or when D_max ends before T-8", async () => {
    const batches = new RecordingBatchEnqueuer();
    const make = (apps: AdjustTrackedApp[], token: string | null, maxWindowDays = 60) =>
      createCohortMaturityTick({
        apps: new MemoryApps(apps),
        credentials: new MemoryCredentials(token),
        batches,
        maxWindowDays,
        clock: () => NOW,
      });
    expect(await make([], "t")()).toEqual({ status: "skipped", reason: "no-apps" });
    expect(await make(APPS, null)()).toEqual({ status: "skipped", reason: "no-credential" });
    expect(await make(APPS, "t", 7)()).toEqual({ status: "skipped", reason: "empty-window" });
    expect(batches.plans).toEqual([]);
  });
});

describe("createCohortMaturityTick for Apps with a new token", () => {
  it("plans a batch of its own for those Apps only, even when the batch of the day exists", async () => {
    const batches = new RecordingBatchEnqueuer();
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches,
      clock: () => NOW,
    });
    await tick();
    expect(await tick({ data: { queue: "cohort-maturity", appIds: [IOS_APP_ID] } })).toMatchObject({
      status: "planned",
      apps: 1,
      jobs: 1,
    });
    expect(batches.plans).toHaveLength(2);
    const own = batches.plans[1];
    expect(own?.apps).toEqual([{ appId: IOS_APP_ID, appToken: IOS_TOKEN }]);
    expect(own?.parentJobId).not.toBe(batches.plans[0]?.parentJobId);
    expect(own?.pulls.map((pull) => pull.data.accountIds)).toEqual([[IOS_TOKEN]]);
    expect(batches.plans[0]?.pulls.some((pull) => pull.jobId === own?.pulls[0]?.jobId)).toBe(false);
  });

  it("skips when none of the named Apps has a token", async () => {
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches: new RecordingBatchEnqueuer(),
      clock: () => NOW,
    });
    expect(await tick({ data: { appIds: ["00000000-0000-4000-8000-000000000000"] } })).toEqual({
      status: "skipped",
      reason: "no-apps",
    });
  });
});

describe("createCohortMaturityTick by country", () => {
  it("enqueues the T-8..D_max country pulls apart from the batch, and a backfill for apps without one", async () => {
    const batches = new RecordingBatchEnqueuer();
    const pulls = new RecordingPullEnqueuer();
    const coverage = new MemoryCountryCoverage([ANDROID_TOKEN]);
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches,
      pulls,
      countryCoverage: coverage,
      maxWindowDays: 30,
      clock: () => NOW,
    });

    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 1, batchDate: "2026-12-13" });
    expect(batches.plans[0]?.pulls.every((pull) => pull.data.kind === "cohort")).toBe(true);
    // Newest slice first for every app group, then the older slices: the recent install days land first. The 2 day
    // tail slice leaves room in the app-day budget for both apps in one call.
    expect(pulls.enqueued.flat().map((pull) => [pull.data.accountId, pull.data.profile, pull.data.fromDate])).toEqual([
      ...["2026-11-29", "2026-11-22", "2026-11-15"].flatMap((from) => [
        [ANDROID_TOKEN, "cohort_maturity", from],
        [IOS_TOKEN, "cohort_maturity", from],
      ]),
      [groupAccountId([ANDROID_TOKEN, IOS_TOKEN]), "cohort_maturity", "2026-11-13"],
      ...["2026-11-06", "2026-10-30", "2026-10-23", "2026-10-16", "2026-10-14"].map((from) => [
        IOS_TOKEN,
        "backfill",
        from,
      ]),
    ]);
    expect(coverage.asked).toEqual([{ tokens: [ANDROID_TOKEN, IOS_TOKEN], from: "2026-10-14", to: "2026-11-12" }]);
  });

  it("still enqueues the country pulls when the batch of the day already exists", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createCohortMaturityTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      batches: new RecordingBatchEnqueuer(),
      pulls,
      countryCoverage: new MemoryCountryCoverage([ANDROID_TOKEN, IOS_TOKEN]),
      clock: () => NOW,
    });
    await tick();
    expect(await tick()).toEqual({ status: "skipped", reason: "already-planned" });
    // 7 slices of 7 days with one app each, and the 4 day tail slice with both apps in one call.
    expect(pulls.enqueued.map((list) => list.length)).toEqual([15, 15]);
  });
});
