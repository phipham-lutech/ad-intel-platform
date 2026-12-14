import { ANDROID_APP_ID, ANDROID_TOKEN, IOS_APP_ID, IOS_TOKEN } from "./testing/fixtures";
import { MemoryApps, MemoryCredentials, RecordingBatchEnqueuer, RecordingPullEnqueuer } from "./testing/support";
import { createCohortMaturityTick, createMmpHotTick } from "./tick";

import type { AdjustTrackedApp } from "./plan";

const APPS: AdjustTrackedApp[] = [
  { appId: ANDROID_APP_ID, appToken: ANDROID_TOKEN, os: "android" },
  { appId: IOS_APP_ID, appToken: IOS_TOKEN, os: "ios" },
];
const NOW = new Date("2026-12-12T19:00:00Z");

describe("createMmpHotTick", () => {
  it("enqueues the T-7..T-0 pulls of every mapped app", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpHotTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials(),
      pulls,
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(pulls.enqueued).toHaveLength(1);
    expect(pulls.enqueued[0]?.map((pull) => [pull.data.accountId, pull.data.kind])).toEqual([
      [ANDROID_TOKEN, "cohort"],
      [IOS_TOKEN, "cohort"],
      [IOS_TOKEN, "skan"],
    ]);
    expect(pulls.enqueued[0]?.[0]?.data).toMatchObject({ fromDate: "2026-12-06", date: "2026-12-13" });
  });

  it("does nothing when no app has an Adjust token", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpHotTick({ apps: new MemoryApps([]), credentials: new MemoryCredentials(), pulls });
    expect(await tick()).toEqual({ status: "skipped", reason: "no-apps" });
    expect(pulls.enqueued).toEqual([]);
  });

  it("lets Apps without a token match theirs before it reads the tracked Apps", async () => {
    const pulls = new RecordingPullEnqueuer();
    const apps = new MemoryApps([]);
    const synced: string[] = [];
    const tick = createMmpHotTick({
      apps,
      credentials: new MemoryCredentials("api-token"),
      pulls,
      syncApps: (apiToken) => {
        synced.push(apiToken);
        apps.apps = APPS;
        return Promise.resolve();
      },
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(synced).toEqual(["api-token"]);
  });

  it("does not match tokens without an Adjust credential", async () => {
    const syncApps = jest.fn(() => Promise.resolve());
    const tick = createMmpHotTick({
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
    const tick = createMmpHotTick({ apps: new MemoryApps(APPS), credentials: new MemoryCredentials(null), pulls });
    expect(await tick()).toEqual({ status: "skipped", reason: "no-credential" });
    expect(pulls.enqueued).toEqual([]);
  });
});

describe("createCohortMaturityTick", () => {
  it("enqueues one batch with a cohort pull per app for T-8..D_max", async () => {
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
    expect(plan?.pulls.map((pull) => pull.data.accountId)).toEqual([ANDROID_TOKEN, IOS_TOKEN]);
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
