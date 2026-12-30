import { loadSchedulerConfig } from "./config";
import { createScheduler, PLAN_JOB_NAME } from "./scheduler";
import { QUEUE_NAMES, TICK_JOB_NAME, type QueueName } from "../runtime/queue-registry";
import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";

import type { PullContext, PullJobData } from "../runtime/pull-processor";
import type { Job } from "bullmq";

const NOW = Date.parse("2026-12-13T10:20:00+07:00");
const ACCOUNT_ID = "5b2f8f4e-0f3c-4c1e-9d3f-111111111111";

function setup(now: number = NOW): {
  store: MemorySchedulerStore;
  sink: MemoryJobSink;
  scheduler: ReturnType<typeof createScheduler>;
} {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-1", "meta");
  store.addAccount({
    id: ACCOUNT_ID,
    platform: "meta",
    externalId: "act_101",
    isTracked: true,
    credentialId: "cred-1",
  });
  const sink = new MemoryJobSink();
  const scheduler = createScheduler({
    store,
    sink,
    config: loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "35" }),
    sources: {},
    now: () => now,
  });
  return { store, sink, scheduler };
}

function tickJob(queue: string): Job {
  return { name: TICK_JOB_NAME, data: { queue }, id: "1", queueName: queue } as unknown as Job;
}

// A tick BullMQ's job scheduler created for the slot `scheduledIso`.
function scheduledTickJob(queue: string, scheduledIso: string): Job {
  const repeatJobKey = `${queue}-schedule`;
  const id = `repeat:${repeatJobKey}:${String(Date.parse(scheduledIso))}`;
  return { name: TICK_JOB_NAME, data: { queue }, id, repeatJobKey, queueName: queue } as unknown as Job;
}

const context = {} as PullContext;

describe("createScheduler ticks", () => {
  function hotAt(iso: string, queue: "delivery-hot" | "delivery-today" = "delivery-hot") {
    const sink = new MemoryJobSink();
    const { store } = setup();
    const scheduler = createScheduler({ store, sink, config: loadSchedulerConfig({}), now: () => Date.parse(iso) });
    return { sink, scheduler, queue, tick: () => scheduler.tick(queue)(tickJob(queue)) };
  }

  const scheduledRun = (run: ReturnType<typeof hotAt>, scheduledIso: string) =>
    run.scheduler.tick(run.queue)(scheduledTickJob(run.queue, scheduledIso));

  const delivery = (jobs: readonly { data: { kind: string; date: string } }[]) =>
    jobs.filter((job) => job.data.kind === "delivery").map((job) => job.data.date);

  it("delivery-today tick pulls today on every tick and nothing older", async () => {
    const run = hotAt("2026-12-13T10:15:02+07:00", "delivery-today");
    await run.tick();
    expect(delivery(run.sink.jobs)).toEqual(["2026-12-13"]);
    expect(run.sink.jobs.every((job) => job.queue === "delivery-today")).toBe(true);
  });

  it("delivery-hot tick never pulls today, only yesterday on the first tick of an hour", async () => {
    const run = hotAt("2026-12-13T10:00:04+07:00");
    await run.tick();
    expect(delivery(run.sink.jobs)).toEqual(["2026-12-12"]);
  });

  it("delivery-hot tick adds T-2..T-7 on the first tick of every 4 hours", async () => {
    const run = hotAt("2026-12-13T19:00:04+07:00");
    await run.tick();
    expect(delivery(run.sink.jobs)).toEqual([
      "2026-12-12",
      "2026-12-11",
      "2026-12-10",
      "2026-12-09",
      "2026-12-08",
      "2026-12-07",
      "2026-12-06",
    ]);
  });

  it("delivery-hot tick scheduled at the start of the 4 hours still adds T-2..T-7 when it runs late", async () => {
    const run = hotAt("2026-12-13T19:25:00+07:00");
    await scheduledRun(run, "2026-12-13T19:00:00+07:00");
    expect(delivery(run.sink.jobs)).toHaveLength(7);
    const next = hotAt("2026-12-13T20:25:00+07:00");
    await scheduledRun(next, "2026-12-13T20:00:00+07:00");
    expect(delivery(next.sink.jobs)).toEqual(["2026-12-12"]);
  });

  it("delivery-stabilize tick pushes T-8..T-14", async () => {
    const { sink, scheduler } = setup();
    await scheduler.tick("delivery-stabilize")(tickJob("delivery-stabilize"));
    const dates = sink.jobs.filter((job) => job.data.kind === "delivery").map((job) => job.data.date);
    expect(dates).toHaveLength(7);
    expect([dates[0], dates.at(-1)]).toEqual(["2026-12-05", "2026-11-29"]);
    const country = sink.jobs.filter((job) => job.data.kind === "delivery_country").map((job) => job.data.date);
    expect(country).toEqual(dates);
  });

  it("delivery-hot tick adds the by-country pull for the same days on every hourly tick", async () => {
    const first = hotAt("2026-12-13T10:00:04+07:00");
    await first.tick();
    const country = first.sink.jobs.filter((job) => job.data.kind === "delivery_country");
    expect(country.map((job) => job.data.date)).toEqual(["2026-12-12"]);
    expect(country.every((job) => job.data.tier === "hot" && job.queue === "delivery-hot")).toBe(true);
    const later = hotAt("2026-12-13T12:00:02+07:00");
    await later.tick();
    const laterCountry = later.sink.jobs.filter((job) => job.data.kind === "delivery_country");
    expect(laterCountry.map((job) => job.data.date)).toEqual(["2026-12-12"]);
  });

  it("structure-sync tick pushes one structure job", async () => {
    const { sink, scheduler } = setup();
    await scheduler.tick("structure-sync")(tickJob("structure-sync"));
    expect(sink.jobs.map((job) => job.data.kind)).toEqual(["structure"]);
  });

  it("structure-sync tick lets an account go first only until its structure was read today", async () => {
    const { store, sink, scheduler } = setup();
    store.structureSynced.set("2026-12-12", new Set([ACCOUNT_ID]));
    await scheduler.tick("structure-sync")(tickJob("structure-sync"));
    store.structureSynced.set("2026-12-13", new Set([ACCOUNT_ID]));
    await scheduler.tick("structure-sync")(tickJob("structure-sync"));
    expect(sink.jobs.map((job) => job.priority)).toEqual([1, 3]);
  });

  it("gap-recovery tick fills Gaps and also drives the backfill of new Ad Accounts", async () => {
    const { store, sink, scheduler } = setup();
    const result: unknown = await scheduler.tick("gap-recovery")(tickJob("gap-recovery"));
    expect(result).toMatchObject({ gaps: { gapHours: expect.any(Number) as unknown }, backfill: { planned: 2 } });
    expect(sink.jobs.some((job) => job.queue === "backfill")).toBe(true);
    expect(sink.jobs.some((job) => job.data.hours !== undefined && job.queue !== "backfill")).toBe(true);
    expect(store.plans.has(ACCOUNT_ID)).toBe(true);
  });

  it("account-discovery tick runs the discovery scan", async () => {
    const { scheduler } = setup();
    expect(await scheduler.tick("account-discovery")(tickJob("account-discovery"))).toMatchObject({ discovered: 0 });
  });

  it("pushes nothing for an Ad Account whose credential is revoked", async () => {
    const { store, sink, scheduler } = setup();
    store.setCredentialStatus("cred-1", "error");
    for (const queue of [
      "delivery-hot",
      "delivery-stabilize",
      "structure-sync",
      "gap-recovery",
      "gap-today",
    ] as const) {
      await scheduler.tick(queue)(tickJob(queue));
    }
    expect(sink.jobs).toEqual([]);
  });
});

describe("createScheduler queue handlers", () => {
  it("adds the tick handler to the queues the scheduler fires", () => {
    const { scheduler } = setup();
    const withTick = QUEUE_NAMES.filter((name) => scheduler.queueHandlers(name).tick !== undefined);
    expect(withTick.sort()).toEqual(
      [
        "account-discovery",
        "delivery-hot",
        "delivery-stabilize",
        "delivery-today",
        "gap-recovery",
        "gap-today",
        "reconcile-requests",
        "reconciliation",
        "structure-sync",
      ].sort(),
    );
  });

  it("guards the pull handlers of a queue with the credential check", async () => {
    const { store, scheduler } = setup();
    const calls: string[] = [];
    const handlers = scheduler.queueHandlers("delivery-hot", {
      meta: (data) => Promise.resolve(calls.push(data.accountId)),
    });
    const pull = handlers.pull;
    if (typeof pull === "function" || pull === undefined) {
      throw new Error("expected platform pull handlers");
    }
    const data: PullJobData = { platform: "meta", accountId: "act_101", date: "2026-12-12", kind: "delivery" };
    await pull.meta?.(data, context);
    store.setCredentialStatus("cred-1", "error");
    await pull.meta?.(data, context);
    expect(calls).toEqual(["act_101"]);
  });

  it("serves a plan job on the backfill queue that plans one Ad Account at once", async () => {
    const { store, sink, scheduler } = setup();
    const plan = scheduler.queueHandlers("backfill").jobs?.[PLAN_JOB_NAME];
    expect(plan).toBeDefined();
    const result: unknown = await plan?.({ name: PLAN_JOB_NAME, data: { adAccountId: ACCOUNT_ID } } as unknown as Job);
    expect(result).toMatchObject({ planned: 2 });
    expect(store.plans.has(ACCOUNT_ID)).toBe(true);
    expect(sink.jobs.length).toBeGreaterThan(0);
  });

  it("rejects a plan job without an Ad Account id", async () => {
    const { scheduler } = setup();
    const plan = scheduler.queueHandlers("backfill").jobs?.[PLAN_JOB_NAME];
    await expect(plan?.({ name: PLAN_JOB_NAME, data: {} } as unknown as Job)).rejects.toThrow(/plan job/);
  });

  it("has no scheduler handler for the queues it does not own", () => {
    const { scheduler } = setup();
    const names: QueueName[] = [
      "fx-daily",
      "cohort-maturity",
      "mmp-today",
      "mmp-hot",
      "enrichment-sync",
      "credential-check",
      "ai-attributes",
      "video-facts",
      "ai-insights",
    ];
    for (const name of names) {
      expect(scheduler.queueHandlers(name)).toEqual({});
    }
  });
});

describe("createScheduler delivery-today by country", () => {
  it("pulls today's by-country breakdown on every tick, after the delivery", async () => {
    for (const at of ["10:01", "10:16", "10:31", "10:46"]) {
      const { sink, scheduler } = setup(Date.parse(`2026-12-13T${at}:00+07:00`));
      await scheduler.runTier("delivery-today");
      expect(sink.jobs.map((job) => [job.data.kind, job.data.date])).toEqual([
        ["delivery", "2026-12-13"],
        ["delivery_country", "2026-12-13"],
      ]);
    }
  });

  it("dates the pull by the time the tick ran, so a tick late past midnight pulls the new today", async () => {
    const late = setup(Date.parse("2026-12-14T00:05:00+07:00"));
    await late.scheduler.tick("delivery-today")(scheduledTickJob("delivery-today", "2026-12-13T23:45:00+07:00"));
    expect(late.sink.jobs.map((job) => [job.data.kind, job.data.date])).toEqual([
      ["delivery", "2026-12-14"],
      ["delivery_country", "2026-12-14"],
    ]);
  });
});

describe("createScheduler by country of Google and TikTok", () => {
  const IDS = { google: "5b2f8f4e-0f3c-4c1e-9d3f-444444444444", tiktok: "5b2f8f4e-0f3c-4c1e-9d3f-555555555555" };

  function setupBoth() {
    const both = setup();
    for (const platform of ["google", "tiktok"] as const) {
      both.store.addCredential(`cred-${platform}`, platform);
      both.store.addAccount({
        id: IDS[platform],
        platform,
        externalId: platform,
        isTracked: true,
        credentialId: `cred-${platform}`,
      });
    }
    return both;
  }
  const countryOf = (sink: MemoryJobSink) =>
    sink.jobs
      .filter((job) => job.data.kind === "delivery_country" && job.data.platform !== "meta")
      .map((job) => [job.queue, job.data.platform, job.data.date, job.priority]);

  it("never adds a job to the delivery-today tick", async () => {
    const { sink, scheduler } = setupBoth();
    await scheduler.runTier("delivery-today");
    expect(sink.jobs).toHaveLength(4);
    expect(countryOf(sink)).toEqual([]);
  });

  it("pulls today and yesterday on every delivery-hot tick, behind the totals", async () => {
    const { sink, scheduler } = setupBoth();
    await scheduler.runTier("delivery-hot");
    expect(countryOf(sink)).toEqual([
      ["delivery-hot", "google", "2026-12-12", 8],
      ["delivery-hot", "tiktok", "2026-12-12", 8],
      ["delivery-hot", "google", "2026-12-13", 8],
      ["delivery-hot", "tiktok", "2026-12-13", 8],
    ]);
  });

  it("reads the structure of Google every 4 hours, and every hour once its quota is unlimited", async () => {
    const tick = async (time: string, quota: string) => {
      const { store } = setupBoth();
      const sink = new MemoryJobSink();
      store.structureSynced.set("2026-12-13", new Set([ACCOUNT_ID, ...Object.values(IDS)]));
      const config = loadSchedulerConfig({ GOOGLE_ADS_DAILY_OPERATIONS: quota });
      const now = () => Date.parse(`2026-12-13T${time}:04+07:00`);
      await createScheduler({ store, sink, config, now }).tick("structure-sync")(tickJob("structure-sync"));
      return sink.jobs.map((job) => job.data.platform).toSorted();
    };
    expect(await tick("10:00", "15000")).toEqual(["meta", "tiktok"]);
    expect(await tick("11:00", "15000")).toEqual(["google", "meta", "tiktok"]);
    expect(await tick("10:00", "unlimited")).toEqual(["google", "meta", "tiktok"]);
  });

  it("spends most of a day's Google queries on today", async () => {
    const jobsOf = async (quota: string) => {
      const { store } = setupBoth();
      const sink = new MemoryJobSink();
      const start = Date.parse("2026-12-13T00:00:00+07:00");
      let minute = 0;
      const now = () => start + minute * 60_000;
      const config = loadSchedulerConfig({ GOOGLE_ADS_DAILY_OPERATIONS: quota });
      const scheduler = createScheduler({ store, sink, config, now });
      for (minute = 0; minute < 24 * 60; minute += 1) {
        if (minute % 15 === 1) await scheduler.runTier("delivery-today");
        if (minute % 60 === 5) await scheduler.runTier("delivery-hot");
        if (minute % 240 === 215) await scheduler.runTier("delivery-stabilize");
        if (minute % 60 === 20) {
          await scheduler.runTier("structure-sync");
          store.structureSynced.set("2026-12-13", new Set(Object.values(IDS)));
        }
      }
      const jobs = sink.jobs.filter((job) => job.data.platform === "google");
      const structure = jobs.filter((job) => job.data.kind === "structure").length;
      const today = jobs.filter((job) => job.data.kind !== "structure" && job.data.date === "2026-12-13").length;
      return { today, older: jobs.length - structure - today, structure };
    };
    expect(await jobsOf("")).toEqual({ today: 120, older: 60, structure: 7 });
    expect(await jobsOf("unlimited")).toEqual({ today: 120, older: 60, structure: 24 });
  });

  it("pulls today for a newly tracked Ad Account and for a today request", async () => {
    const { store, sink, scheduler } = setupBoth();
    await scheduler.runAccountTracked(IDS.google);
    expect(countryOf(sink)).toEqual([["delivery-hot", "google", "2026-12-13", 2]]);
    sink.clear();
    store.reconcileRequests.push({
      id: "req-1",
      adAccountId: IDS.tiktok,
      scope: "today",
      status: "queued",
      error: null,
    });
    await scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"));
    expect(countryOf(sink)).toEqual([["delivery-hot", "tiktok", "2026-12-13", 2]]);
  });
});

describe("createScheduler runAccountTracked", () => {
  it("pulls the structure and today's delivery of a newly tracked Ad Account, ahead of the ticks", async () => {
    const { sink, scheduler } = setup();

    expect(await scheduler.runAccountTracked(ACCOUNT_ID)).toEqual({ jobs: 3 });
    expect(sink.jobs.map((job) => [job.queue, job.data.kind, job.data.date])).toEqual([
      ["structure-sync", "structure", "2026-12-13"],
      ["delivery-today", "delivery", "2026-12-13"],
      ["delivery-today", "delivery_country", "2026-12-13"],
    ]);
    expect(sink.jobs[1]?.dedupeId).toBe("hot|meta|act_101|delivery|2026-12-13");
  });

  it("pulls nothing for an account that is not tracked, has no active credential or does not exist", async () => {
    const { store, sink, scheduler } = setup();
    const untracked = "5b2f8f4e-0f3c-4c1e-9d3f-222222222222";
    store.addAccount({
      id: untracked,
      platform: "meta",
      externalId: "act_102",
      isTracked: false,
      credentialId: "cred-1",
    });

    expect(await scheduler.runAccountTracked(untracked)).toEqual({ jobs: 0 });
    expect(await scheduler.runAccountTracked("5b2f8f4e-0f3c-4c1e-9d3f-333333333333")).toEqual({ jobs: 0 });
    expect(sink.jobs).toEqual([]);
  });
});

describe("createScheduler reconciliation runs", () => {
  it("records the nightly run with the window it re-pulled", async () => {
    const { store, sink, scheduler } = setup();
    await scheduler.tick("reconciliation")(tickJob("reconciliation"));
    expect(store.reconciliations).toEqual([
      {
        windowFrom: "2026-12-06",
        windowTo: "2026-12-12",
        compared: sink.jobs.length,
        changed: 0,
        skipped: 0,
        maxDelta: "0",
        status: "ok",
        error: null,
      },
    ]);
  });

  it("records a run for a request queued from Data Health and marks the request done", async () => {
    const { store, scheduler } = setup();
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "window", status: "queued", error: null });
    await scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"));
    expect(store.reconciliations).toHaveLength(1);
    expect(store.reconcileRequests[0]).toMatchObject({ status: "done", error: null });
  });

  it("pulls today and yesterday first for a request, and leaves today out of the nightly pass", async () => {
    const { store, sink, scheduler } = setup();
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "window", status: "queued", error: null });
    await scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"));
    const todayJobs = sink.jobs.filter((job) => job.data.date === "2026-12-13");
    expect(todayJobs.map((job) => [job.queue, job.data.kind])).toEqual([
      ["delivery-today", "delivery"],
      ["delivery-today", "delivery_country"],
    ]);
    expect(sink.jobs.slice(0, 2)).toEqual(todayJobs);
    // Yesterday, by country included, comes before every older day: by position and by BullMQ priority.
    expect(sink.jobs.slice(2).map((job) => [job.data.date, job.data.kind, job.priority])).toEqual([
      ["2026-12-12", "delivery", 1],
      ["2026-12-12", "delivery_country", 2],
      ["2026-12-11", "delivery", 2],
      ["2026-12-10", "delivery", 3],
      ["2026-12-09", "delivery", 4],
      ["2026-12-08", "delivery", 5],
      ["2026-12-07", "delivery", 6],
      ["2026-12-06", "delivery", 7],
    ]);
    expect(store.reconciliations[0]).toMatchObject({ windowFrom: "2026-12-06", windowTo: "2026-12-13" });

    sink.clear();
    await scheduler.tick("delivery-today")(tickJob("delivery-today"));
    expect(todayJobs.map((job) => job.dedupeId)).toEqual(expect.arrayContaining(sink.jobs.map((job) => job.dedupeId)));

    sink.clear();
    await scheduler.tick("reconciliation")(tickJob("reconciliation"));
    expect(sink.jobs.some((job) => job.data.date === "2026-12-13")).toBe(false);
  });

  it("pulls only today for a today request, and leaves the last reconciliation run alone", async () => {
    const { store, sink, scheduler } = setup();
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "today", status: "queued", error: null });
    await scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"));
    expect(sink.jobs.map((job) => [job.queue, job.data.date, job.data.kind])).toEqual([
      ["delivery-today", "2026-12-13", "delivery"],
      ["delivery-today", "2026-12-13", "delivery_country"],
    ]);
    expect(store.reconciliations).toEqual([]);
    expect(store.reconcileRequests[0]).toMatchObject({ status: "done", error: null });
  });

  it("keeps the error on a today request that failed, without a failed reconciliation run", async () => {
    const { store, scheduler } = setup();
    store.trackedAccounts = () => Promise.reject(new Error("db down"));
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "today", status: "queued", error: null });
    await expect(scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"))).rejects.toThrow("db down");
    expect(store.reconciliations).toEqual([]);
    expect(store.reconcileRequests[0]).toMatchObject({ status: "failed", error: "db down" });
  });

  it("records no run when nothing is queued", async () => {
    const { store, scheduler } = setup();
    await scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"));
    expect(store.reconciliations).toEqual([]);
  });

  it("records a failed run for a pass that threw, rethrows, and keeps the error on the request", async () => {
    const { store, scheduler } = setup();
    store.suspectHours = () => Promise.reject(new Error("db down"));
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "window", status: "queued", error: null });
    await expect(scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"))).rejects.toThrow("db down");
    await expect(scheduler.tick("reconciliation")(tickJob("reconciliation"))).rejects.toThrow("db down");
    const failed = {
      windowFrom: "2026-12-06",
      windowTo: "2026-12-12",
      compared: 0,
      changed: 0,
      skipped: 0,
      maxDelta: "0",
      status: "failed",
      error: "db down",
    };
    // The request also covers today, the nightly pass stops at yesterday.
    expect(store.reconciliations).toEqual([{ ...failed, windowTo: "2026-12-13" }, failed]);
    expect(store.reconcileRequests[0]).toMatchObject({ status: "failed", error: "db down" });
  });

  it("rethrows the pass error even when the failed run cannot be written", async () => {
    const { store, scheduler } = setup();
    store.suspectHours = () => Promise.reject(new Error("source down"));
    store.recordReconciliation = () => Promise.reject(new Error("write down"));
    await expect(scheduler.tick("reconciliation")(tickJob("reconciliation"))).rejects.toThrow("source down");
  });

  it("reconciles only the Ad Account a queued request names", async () => {
    const { store, sink, scheduler } = setup();
    store.addAccount({
      id: "5b2f8f4e-0f3c-4c1e-9d3f-222222222222",
      platform: "meta",
      externalId: "act_202",
      isTracked: true,
      credentialId: "cred-1",
    });
    store.reconcileRequests.push({
      id: "req-1",
      adAccountId: ACCOUNT_ID,
      scope: "window",
      status: "queued",
      error: null,
    });
    await scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"));
    expect([...new Set(sink.jobs.map((job) => job.data.accountId))]).toEqual(["act_101"]);
    expect(store.reconcileRequests[0]).toMatchObject({ status: "done" });
  });

  it("queues the picked hours next to a request that failed", async () => {
    const { store, sink, scheduler } = setup();
    store.suspectHours = () => Promise.reject(new Error("db down"));
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "window", status: "queued", error: null });
    store.hourSyncs.push({ id: "h1", adAccountId: ACCOUNT_ID, reportingDate: "2026-12-13", hours: [7] });
    await expect(scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"))).rejects.toThrow("db down");
    expect(sink.jobs.map((job) => job.data.hours)).toEqual([[7]]);
  });

  it("runs the request, and still fails the tick, when the picked hours cannot be read", async () => {
    const { store, scheduler } = setup();
    store.openHourSyncs = () => Promise.reject(new Error("no table"));
    store.reconcileRequests.push({ id: "req-1", adAccountId: null, scope: "today", status: "queued", error: null });
    await expect(scheduler.tick("reconcile-requests")(tickJob("reconcile-requests"))).rejects.toThrow("no table");
    expect(store.reconcileRequests[0]).toMatchObject({ status: "done" });
  });
});
