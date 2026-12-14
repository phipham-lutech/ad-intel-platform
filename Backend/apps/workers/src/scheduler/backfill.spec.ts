import { reconcileBackfill } from "./backfill";
import { loadSchedulerConfig } from "./config";
import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";

const NOW = Date.parse("2026-12-13T10:20:00+07:00");
const config = loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "12", SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: "10" });
// today 2026-12-13, backfill window 2026-12-01 .. 2026-12-05 (T-12 .. T-8)
const WINDOW_DATES = ["2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"];

function setup(): {
  store: MemorySchedulerStore;
  sink: MemoryJobSink;
  run: (only?: string) => ReturnType<typeof reconcileBackfill>;
} {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-1", "meta");
  store.addAccount({
    id: "acc-meta",
    platform: "meta",
    externalId: "act_101",
    isTracked: true,
    credentialId: "cred-1",
  });
  const sink = new MemoryJobSink();
  return {
    store,
    sink,
    run: (only) =>
      reconcileBackfill({ store, sink, config, now: () => NOW }, only === undefined ? {} : { adAccountId: only }),
  };
}

function markDayOk(store: MemorySchedulerStore, accountId: string, date: string): void {
  for (const [key, row] of store.watermarks) {
    if (row.adAccountId === accountId && row.reportingDate === date) {
      store.watermarks.set(key, { ...row, status: "ok" });
    }
  }
}

describe("reconcileBackfill", () => {
  it("plans a newly tracked Ad Account once and pushes one low priority job per day, newest day first", async () => {
    const { store, sink, run } = setup();

    const report = await run();

    expect(report).toMatchObject({ planned: 1, jobs: 5 });
    expect(store.plans.get("acc-meta")).toMatchObject({
      windowFrom: "2026-12-01",
      windowTo: "2026-12-05",
      completed: false,
    });
    expect(sink.jobs.map((job) => job.data.date)).toEqual(WINDOW_DATES);
    expect(sink.jobs.every((job) => job.queue === "backfill" && job.data.tier === "backfill")).toBe(true);
    expect(store.statusOf("acc-meta", "2026-12-03", 14)).toBe("pending");
  });

  it("plans only once, and pushes the same dedupe ids on every later scan", async () => {
    const { store, sink, run } = setup();
    await run();
    const seeded = store.watermarks.size;
    const firstIds = sink.jobs.map((job) => job.dedupeId);
    sink.clear();

    const report = await run();

    expect(report.planned).toBe(0);
    expect(store.watermarks.size).toBe(seeded);
    expect(sink.jobs.map((job) => job.dedupeId)).toEqual(firstIds);
  });

  it("does not plan an Ad Account that is not tracked or whose credential is not active", async () => {
    const { store, sink, run } = setup();
    store.addAccount({
      id: "acc-off",
      platform: "meta",
      externalId: "act_off",
      isTracked: false,
      credentialId: "cred-1",
    });
    store.addCredential("cred-bad", "meta", "error");
    store.addAccount({
      id: "acc-bad",
      platform: "meta",
      externalId: "act_bad",
      isTracked: true,
      credentialId: "cred-bad",
    });

    await run();

    expect([...store.plans.keys()]).toEqual(["acc-meta"]);
    expect(sink.jobs.every((job) => job.data.accountId === "act_101")).toBe(true);
  });

  it("seeds days without hourly data as one hour 0 row flagged hourly_unavailable", async () => {
    const { store, sink } = setup();
    store.addCredential("cred-tt", "tiktok");
    store.addAccount({ id: "acc-tt", platform: "tiktok", externalId: "301", isTracked: true, credentialId: "cred-tt" });
    await reconcileBackfill({ store, sink, config, now: () => NOW }, { adAccountId: "acc-tt" });

    const day = sink.jobs.filter((job) => job.data.accountId === "301");
    expect(day.map((job) => [job.data.date, job.data.granularity])).toEqual([
      ["2026-12-05", "hourly"],
      ["2026-12-04", "hourly"],
      ["2026-12-03", "hourly"],
      ["2026-12-02", "daily"],
      ["2026-12-01", "daily"],
    ]);
    expect(store.watermarks.get("acc-tt|2026-12-01|0")).toMatchObject({ status: "pending", hourlyUnavailable: true });
    expect(store.watermarks.has("acc-tt|2026-12-01|1")).toBe(false);
  });

  it("stops when the credential is revoked: no jobs, the unfinished days keep their pending Watermarks", async () => {
    const { store, sink, run } = setup();
    await run();
    markDayOk(store, "acc-meta", "2026-12-05");
    markDayOk(store, "acc-meta", "2026-12-04");
    store.setCredentialStatus("cred-1", "error");
    sink.clear();

    const report = await run();

    expect(report.jobs).toBe(0);
    expect(sink.jobs).toEqual([]);
    expect(store.statusOf("acc-meta", "2026-12-03", 0)).toBe("pending");
    expect(store.statusOf("acc-meta", "2026-12-01", 23)).toBe("pending");
    expect(store.plans.get("acc-meta")?.completed).toBe(false);
  });

  it("resumes from the unfinished days once the credential is replaced, leaving finished ones", async () => {
    const { store, sink, run } = setup();
    await run();
    markDayOk(store, "acc-meta", "2026-12-05");
    markDayOk(store, "acc-meta", "2026-12-04");
    // the revoked pull finished 10 of the 24 hours of 2026-12-03 before it failed
    for (let hour = 0; hour < 10; hour += 1) {
      store.setWatermark({
        adAccountId: "acc-meta",
        reportingDate: "2026-12-03",
        reportingHour: hour,
        status: "ok",
        hourlyUnavailable: false,
      });
    }
    store.setCredentialStatus("cred-1", "error");
    await run();
    store.addCredential("cred-2", "meta");
    store.replaceCredential("acc-meta", "cred-2");
    sink.clear();

    const report = await run();

    expect(report.planned).toBe(0);
    expect(sink.jobs.map((job) => job.data.date)).toEqual(["2026-12-03", "2026-12-02", "2026-12-01"]);
    expect(sink.jobs[0]?.data.hours).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(store.statusOf("acc-meta", "2026-12-04", 5)).toBe("ok");
  });

  it("completes the plan when every hour of the window is ok", async () => {
    const { store, sink, run } = setup();
    await run();
    for (const date of WINDOW_DATES) {
      markDayOk(store, "acc-meta", date);
    }
    sink.clear();

    const report = await run();

    expect(report).toMatchObject({ completed: 1, jobs: 0 });
    expect(store.plans.get("acc-meta")?.completed).toBe(true);
  });

  it("pushes only the newest days of an account on each scan and the next ones once those are done", async () => {
    const limited = loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "12", SCHEDULER_BACKFILL_DAYS_PER_SCAN: "2" });
    const { store, sink } = setup();
    const deps = { store, sink, config: limited, now: () => NOW };

    await reconcileBackfill(deps);
    expect(sink.jobs.map((job) => job.data.date)).toEqual(["2026-12-05", "2026-12-04"]);
    markDayOk(store, "acc-meta", "2026-12-05");
    markDayOk(store, "acc-meta", "2026-12-04");
    sink.clear();

    await reconcileBackfill(deps);
    expect(sink.jobs.map((job) => job.data.date)).toEqual(["2026-12-03", "2026-12-02"]);
    expect(store.plans.get("acc-meta")?.completed).toBe(false);
  });

  it("serves several Ad Accounts in turn", async () => {
    const { store, sink, run } = setup();
    store.addAccount({ id: "acc-2", platform: "meta", externalId: "act_202", isTracked: true, credentialId: "cred-1" });
    await run();
    expect(sink.jobs.slice(0, 4).map((job) => `${job.data.accountId}:${job.data.date}`)).toEqual([
      "act_101:2026-12-05",
      "act_202:2026-12-05",
      "act_101:2026-12-04",
      "act_202:2026-12-04",
    ]);
  });

  it("plans one Ad Account on request and plans it again when forced, keeping finished hours", async () => {
    const { store, sink, run } = setup();
    await run();
    markDayOk(store, "acc-meta", "2026-12-05");
    sink.clear();

    const forced = await reconcileBackfill(
      { store, sink, config, now: () => NOW },
      { adAccountId: "acc-meta", force: true },
    );

    expect(forced.planned).toBe(1);
    expect(store.statusOf("acc-meta", "2026-12-05", 0)).toBe("ok");
    expect(sink.jobs.map((job) => job.data.date)).toEqual(["2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
  });

  it("backfills a single day when the configuration asks for the shortest window", async () => {
    const { store, sink } = setup();
    const shortest = loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "8" });
    const report = await reconcileBackfill({ store, sink, config: shortest, now: () => NOW });
    expect(report.planned).toBe(1);
    expect(sink.jobs.map((job) => job.data.date)).toEqual(["2026-12-05"]);
  });
});
