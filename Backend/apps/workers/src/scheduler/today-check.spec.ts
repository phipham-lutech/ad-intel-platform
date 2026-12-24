import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";
import { deliveryTodaySlotBefore, repairToday, todayCheckHandlers, verifyToday, VERIFY_DELAY_MS } from "./today-check";

import type { TodayJob, TodayJobs, TodayJobState, VerifyData } from "./today-jobs";
import type { Job } from "bullmq";

const MINUTE = 60_000;
const TODAY = "2026-12-24";
const at = (time: string): number => Date.parse(`${TODAY}T${time}+07:00`);
const TICK = at("10:01:00");
const CHECK = at("10:03:00");

class MemoryTodayJobs implements TodayJobs {
  jobs: TodayJob[] = [];
  readonly asked: { date: string; sinceMs: number }[] = [];
  readonly ran: string[] = [];
  readonly verifies: { data: VerifyData; delayMs: number }[] = [];

  add(accountId: string, state: TodayJobState, reason?: string): void {
    const id = `${accountId}-${state}`;
    this.jobs.push({ id, platform: "meta", accountId, state, ...(reason === undefined ? {} : { reason }) });
  }

  find(date: string, sinceMs: number): Promise<TodayJob[]> {
    this.asked.push({ date, sinceMs });
    return Promise.resolve(this.jobs);
  }

  runNow(jobId: string): Promise<boolean> {
    this.ran.push(jobId);
    return Promise.resolve(true);
  }

  verifyLater(data: VerifyData, delayMs: number): Promise<void> {
    this.verifies.push({ data, delayMs });
    return Promise.resolve();
  }
}

function setup(accountIds: readonly string[], now = CHECK + 1_000) {
  const store = new MemorySchedulerStore();
  store.addCredential("cred", "meta");
  for (const id of accountIds) {
    store.addAccount({ id: `id-${id}`, platform: "meta", externalId: id, isTracked: true, credentialId: "cred" });
  }
  const synced = (id: string, hour: number, syncedAtMs: number | null): void => {
    store.setWatermark({
      adAccountId: `id-${id}`,
      reportingDate: TODAY,
      reportingHour: hour,
      status: "ok",
      hourlyUnavailable: false,
      syncedAtMs,
    });
  };
  const sink = new MemoryJobSink();
  const jobs = new MemoryTodayJobs();
  const warnings: string[] = [];
  const deps = {
    store,
    sink,
    jobs,
    everyMs: 15 * MINUTE,
    now: () => now,
    warn: (message: string) => {
      warnings.push(message);
    },
  };
  return { store, sink, jobs, warnings, deps, synced };
}

describe("deliveryTodaySlotBefore", () => {
  it.each([
    ["10:03:00", 15, "10:01:00"],
    ["10:18:00", 15, "10:16:00"],
    ["00:03:00", 15, "00:01:00"],
    ["10:03:00", 5, "10:01:00"],
    ["10:01:00", 2, "09:59:00"],
  ])("finds the tick before %s when it ticks every %d minutes", (check, every, tick) => {
    expect(deliveryTodaySlotBefore(at(check), every * MINUTE)).toBe(at(tick));
  });
});

describe("repairToday", () => {
  it("does nothing when every account was read since the tick", async () => {
    const { deps, sink, jobs, synced } = setup(["a", "b"]);
    synced("a", 10, TICK + 5_000);
    synced("b", 10, TICK);

    expect(await repairToday(deps, CHECK)).toMatchObject({ fresh: 2, late: [], promoted: 0, requeued: 0 });
    expect(sink.jobs).toEqual([]);
    expect(jobs.ran).toEqual([]);
    expect(jobs.verifies).toEqual([]);
    expect(jobs.asked).toEqual([{ date: TODAY, sinceMs: TICK }]);
  });

  it("queues again only the accounts whose pull failed or never ran, with the dedupe id of the tick", async () => {
    const { deps, sink, jobs, synced } = setup(["ok", "failed", "missing"]);
    synced("ok", 10, TICK + 5_000);
    synced("failed", 10, TICK - 15 * MINUTE);
    jobs.add("failed", "failed", "socket hang up");

    expect(await repairToday(deps, CHECK)).toMatchObject({ fresh: 1, promoted: 0, requeued: 2 });
    expect(sink.jobs.map((job) => job.dedupeId)).toEqual([
      `hot|meta|failed|delivery|${TODAY}`,
      `hot|meta|missing|delivery|${TODAY}`,
    ]);
    expect(sink.jobs.every((job) => job.queue === "delivery-today" && job.data.hours === undefined)).toBe(true);
    expect(jobs.verifies).toEqual([{ data: { slotMs: TICK }, delayMs: VERIFY_DELAY_MS }]);
  });

  it("runs a pull that waits out its backoff now instead of adding one", async () => {
    const { deps, sink, jobs } = setup(["a"]);
    jobs.add("a", "retrying");

    expect(await repairToday(deps, CHECK)).toMatchObject({ promoted: 1, requeued: 0 });
    expect(jobs.ran).toEqual(["a-retrying"]);
    expect(sink.jobs).toEqual([]);
  });

  it.each(["live", "rate_limited", "done", "rejected"] as const)(
    "leaves a pull that is %s alone and looks again",
    async (state) => {
      const { deps, sink, jobs } = setup(["a"]);
      jobs.add("a", state);

      expect(await repairToday(deps, CHECK)).toMatchObject({ late: [{ accountId: "a", state }], requeued: 0 });
      expect(sink.jobs).toEqual([]);
      expect(jobs.ran).toEqual([]);
      expect(jobs.verifies).toHaveLength(1);
    },
  );

  it("does not queue again next to a pull that is still open", async () => {
    const { deps, sink, jobs } = setup(["a"]);
    jobs.add("a", "failed");
    jobs.add("a", "live");

    expect(await repairToday(deps, CHECK)).toMatchObject({ late: [{ state: "live" }], requeued: 0 });
    expect(sink.jobs).toEqual([]);
  });

  it("goes by the newest hour: older hours read since the tick do not make the account fresh", async () => {
    const { deps, synced } = setup(["a"]);
    synced("a", 7, TICK + 5_000);
    synced("a", 10, TICK - 15 * MINUTE);

    expect(await repairToday(deps, CHECK)).toMatchObject({ fresh: 0, requeued: 1 });
  });

  it("accepts an account whose platform has no ended hour to report yet", async () => {
    const { deps, sink, jobs } = setup(["a"], at("00:03:01"));
    jobs.add("a", "nothing_due");

    expect(await repairToday(deps, at("00:03:00"))).toMatchObject({ fresh: 1, late: [] });
    expect(sink.jobs).toEqual([]);
    expect(jobs.verifies).toEqual([]);
  });

  it("reports an account that stopped being pulled since the tick, without queueing it", async () => {
    const { deps, store, sink, jobs } = setup(["a"]);
    jobs.add("a", "rejected", "token expired");
    store.setCredentialStatus("cred", "error");

    expect(await repairToday(deps, CHECK)).toMatchObject({
      late: [{ accountId: "a", state: "dropped", reason: "token expired" }],
      requeued: 0,
    });
    expect(sink.jobs).toEqual([]);
    expect(jobs.verifies).toHaveLength(1);
  });

  it("does nothing when it runs after its day has ended", async () => {
    const { deps, sink, jobs } = setup(["a"], at("23:59:00") + 5 * MINUTE);

    expect(await repairToday(deps, at("23:48:00"))).toEqual({ status: "skipped", reason: "day-over" });
    expect(sink.jobs).toEqual([]);
    expect(jobs.asked).toEqual([]);
  });
});

describe("verifyToday", () => {
  it("logs the accounts still behind and why, and repairs nothing", async () => {
    const { deps, sink, jobs, warnings, synced } = setup(["ok", "bad", "gone"]);
    synced("ok", 10, TICK + 5_000);
    jobs.add("bad", "rejected", "permission denied");

    await verifyToday(deps, TICK);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("2 ad accounts");
    expect(warnings[0]).toContain("meta/bad (rejected: permission denied), meta/gone (missing)");
    expect(sink.jobs).toEqual([]);
    expect(jobs.verifies).toEqual([]);
  });

  it("stays silent once everything is in", async () => {
    const { deps, warnings, synced } = setup(["a"]);
    synced("a", 10, TICK + 5_000);
    expect(await verifyToday(deps, TICK)).toMatchObject({ fresh: 1, late: [] });
    expect(warnings).toEqual([]);
  });
});

describe("todayCheckHandlers", () => {
  it("rejects a verify job without a slot", () => {
    const { deps } = setup([]);
    const verify = todayCheckHandlers(deps).jobs?.verify;
    expect(() => verify?.({ data: {} } as unknown as Job)).toThrow(/verify job/);
  });
});
