import { loadSchedulerConfig } from "./config";
import { runGapRecovery } from "./gap-recovery";
import { dateRange } from "./reporting-time";
import { pullJobDataSchema } from "../runtime/pull-processor";
import { queueDefinition } from "../runtime/queue-registry";
import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";

const CREDENTIAL = "cred-1";
const now = Date.parse("2026-12-13T10:20:00+07:00");
const config = loadSchedulerConfig({});

function trackedStore(): { store: MemorySchedulerStore; sink: MemoryJobSink; accountId: string } {
  const store = new MemorySchedulerStore();
  store.addCredential(CREDENTIAL, "meta");
  store.addAccount({
    id: "acc-meta",
    platform: "meta",
    externalId: "act_101",
    isTracked: true,
    credentialId: CREDENTIAL,
  });
  return { store, sink: new MemoryJobSink(), accountId: "acc-meta" };
}

function fillOk(store: MemorySchedulerStore, accountId: string): void {
  for (const date of dateRange("2026-11-13", "2026-12-13")) {
    const hours = date === "2026-12-13" ? 9 : 24;
    for (let hour = 0; hour < hours; hour += 1) {
      store.setWatermark({
        adAccountId: accountId,
        reportingDate: date,
        reportingHour: hour,
        status: "ok",
        hourlyUnavailable: false,
      });
    }
  }
}

function run(store: MemorySchedulerStore, sink: MemoryJobSink): ReturnType<typeof runGapRecovery> {
  return runGapRecovery({ store, sink, config, now: () => now });
}

describe("runGapRecovery", () => {
  it("runs every 30 minutes", () => {
    expect(queueDefinition("gap-recovery").schedule).toEqual({ type: "every", everyMs: 30 * 60_000 });
  });

  it("pushes a job for exactly the missing hour 03:00 of the day, within one scan", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    store.watermarks.delete(`${accountId}|2026-12-12|3`);

    const report = await run(store, sink);

    expect(report).toEqual({ gapHours: 1, jobs: 1 });
    expect(sink.jobs).toHaveLength(1);
    expect(sink.jobs[0]).toMatchObject({
      queue: "delivery-hot",
      data: { platform: "meta", accountId: "act_101", date: "2026-12-12", kind: "delivery", hours: [3] },
    });
    expect(store.statusOf(accountId, "2026-12-12", 3)).toBe("gap_retrying");
  });

  it("marks a pending hour gap_retrying and leaves ok hours alone", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    store.setWatermark({
      adAccountId: accountId,
      reportingDate: "2026-12-12",
      reportingHour: 7,
      status: "pending",
      hourlyUnavailable: false,
    });

    await run(store, sink);

    expect(store.statusOf(accountId, "2026-12-12", 7)).toBe("gap_retrying");
    expect(store.statusOf(accountId, "2026-12-12", 8)).toBe("ok");
  });

  it("sends a gap of T-7 back to the hot queue", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    store.watermarks.delete(`${accountId}|2026-12-06|11`);

    await run(store, sink);

    expect(sink.jobs).toHaveLength(1);
    expect(sink.jobs[0]).toMatchObject({
      queue: "delivery-hot",
      data: { date: "2026-12-06", hours: [11], tier: "hot" },
    });
  });

  it("sends the hours of one day in one job and a day older than T-7 to the stabilization queue", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    for (const hour of [5, 6, 20]) {
      store.watermarks.delete(`${accountId}|2026-12-05|${String(hour)}`);
    }
    store.watermarks.delete(`${accountId}|2026-11-13|0`);

    await run(store, sink);

    expect(sink.jobs).toHaveLength(2);
    expect(sink.jobs).toMatchObject([
      { queue: "delivery-stabilize", data: { date: "2026-11-13", hours: [0], tier: "stabilization" } },
      { queue: "delivery-stabilize", data: { date: "2026-12-05", hours: [5, 6, 20], tier: "stabilization" } },
    ]);
  });

  it("builds job data the pull processor accepts", async () => {
    const { store, sink } = trackedStore();
    await run(store, sink);
    expect(sink.jobs.length).toBeGreaterThan(0);
    for (const job of sink.jobs) {
      expect(pullJobDataSchema.safeParse(job.data).success).toBe(true);
    }
  });

  it("pushes nothing when every hour is covered", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    expect(await run(store, sink)).toEqual({ gapHours: 0, jobs: 0 });
    expect(sink.jobs).toEqual([]);
  });

  it("asks again with the same dedupe id on the next scan while the hour is still missing", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    store.watermarks.delete(`${accountId}|2026-12-12|3`);

    await run(store, sink);
    await run(store, sink);

    expect(sink.jobs).toHaveLength(2);
    expect(sink.jobs[0]?.dedupeId).toBe(sink.jobs[1]?.dedupeId);
  });

  it("stops asking once the hour has an ok Watermark", async () => {
    const { store, sink, accountId } = trackedStore();
    fillOk(store, accountId);
    store.watermarks.delete(`${accountId}|2026-12-12|3`);
    await run(store, sink);
    store.setWatermark({
      adAccountId: accountId,
      reportingDate: "2026-12-12",
      reportingHour: 3,
      status: "ok",
      hourlyUnavailable: false,
    });
    sink.clear();

    await run(store, sink);

    expect(sink.jobs).toEqual([]);
  });

  it("skips an Ad Account whose credential is no longer active", async () => {
    const { store, sink } = trackedStore();
    store.setCredentialStatus(CREDENTIAL, "error");
    expect(await run(store, sink)).toEqual({ gapHours: 0, jobs: 0 });
    expect(store.watermarks.size).toBe(0);
  });

  it("skips an Ad Account the platform reports inactive, though it is still tracked", async () => {
    const store = new MemorySchedulerStore();
    store.addCredential(CREDENTIAL, "meta");
    store.addAccount({
      id: "acc-off",
      platform: "meta",
      externalId: "act_off",
      isTracked: true,
      credentialId: CREDENTIAL,
      inactive: true,
    });
    const sink = new MemoryJobSink();

    expect(await run(store, sink)).toEqual({ gapHours: 0, jobs: 0 });
    expect(sink.jobs).toEqual([]);
  });

  it("leaves an idle Ad Account to the slow lane instead of chasing its missing hours", async () => {
    const store = new MemorySchedulerStore();
    store.addCredential(CREDENTIAL, "meta");
    store.addAccount({
      id: "acc-idle",
      platform: "meta",
      externalId: "act_idle",
      isTracked: true,
      credentialId: CREDENTIAL,
      idle: true,
    });
    const sink = new MemoryJobSink();

    expect(await run(store, sink)).toEqual({ gapHours: 0, jobs: 0 });
    expect(sink.jobs).toEqual([]);
  });
});
