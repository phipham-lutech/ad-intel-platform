import { loadSchedulerConfig } from "./config";
import { runGapRecovery, runGapToday } from "./gap-recovery";
import { hourStartMs } from "./reporting-time";
import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";

const TODAY = "2026-12-13";
const YESTERDAY = "2026-12-12";
const NOW = Date.parse(`${TODAY}T10:24:00+07:00`);
const ACCOUNT = "acc-meta";
const MINUTE = 60_000;

function setup(): { store: MemorySchedulerStore; sink: MemoryJobSink } {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-1", "meta");
  store.addAccount({
    id: ACCOUNT,
    platform: "meta",
    externalId: "act_101",
    isTracked: true,
    credentialId: "cred-1",
  });
  return { store, sink: new MemoryJobSink() };
}

function setOk(store: MemorySchedulerStore, date: string, hour: number, syncedAtMs: number, dayLevel = false): void {
  store.setWatermark({
    adAccountId: ACCOUNT,
    reportingDate: date,
    reportingHour: hour,
    status: "ok",
    hourlyUnavailable: dayLevel,
    syncedAtMs,
  });
}

// Every hour of T-1 and the started hours of today, all read at `syncedAtMs`.
function fill(store: MemorySchedulerStore, syncedAtMs: number, now = NOW): void {
  for (const date of [YESTERDAY, TODAY]) {
    for (let hour = 0; hour < 24; hour += 1) {
      if (hourStartMs(date, hour) <= now) setOk(store, date, hour, syncedAtMs);
    }
  }
}

const run = (
  { store, sink }: ReturnType<typeof setup>,
  now = NOW,
  env: Record<string, string> = {},
): ReturnType<typeof runGapToday> => runGapToday({ store, sink, config: loadSchedulerConfig(env), now: () => now });

describe("runGapToday", () => {
  it("pushes nothing when every ended hour was read after it ended", async () => {
    const kit = setup();
    fill(kit.store, NOW - 8 * MINUTE);
    expect(await run(kit)).toEqual({ gapHours: 0, staleDays: 0, jobs: 0 });
    expect(kit.sink.jobs).toEqual([]);
  });

  it("sends a missing hour of today to delivery-today and marks it", async () => {
    const kit = setup();
    fill(kit.store, NOW - 8 * MINUTE);
    kit.store.watermarks.delete(`${ACCOUNT}|${TODAY}|9`);

    expect(await run(kit)).toEqual({ gapHours: 1, staleDays: 0, jobs: 1 });

    expect(kit.sink.jobs).toMatchObject([{ queue: "delivery-today", priority: 1, data: { date: TODAY, hours: [9] } }]);
    expect(kit.store.statusOf(ACCOUNT, TODAY, 9)).toBe("gap_retrying");
  });

  it("uses the dedupe id of the T-0..T-30 scan, so the two never stack a job", async () => {
    const kit = setup();
    fill(kit.store, NOW - 8 * MINUTE);
    kit.store.watermarks.delete(`${ACCOUNT}|${TODAY}|8`);
    await run(kit);
    const wide = new MemoryJobSink();
    await runGapRecovery({ store: kit.store, sink: wide, config: loadSchedulerConfig({}), now: () => NOW });
    expect(wide.jobs.find((job) => job.data.date === TODAY)?.dedupeId).toBe(kit.sink.jobs[0]?.dedupeId);
  });

  it("re-pulls the whole day, unmarked, when an ok hour was last read while it was still running", async () => {
    const kit = setup();
    fill(kit.store, Date.parse(`${TODAY}T09:46:00+07:00`));

    expect(await run(kit)).toEqual({ gapHours: 0, staleDays: 1, jobs: 1 });

    expect(kit.sink.jobs).toMatchObject([{ queue: "delivery-today", data: { date: TODAY } }]);
    expect(kit.sink.jobs[0]?.data.hours).toBeUndefined();
    expect(kit.store.statusOf(ACCOUNT, TODAY, 9)).toBe("ok");
  });

  it("pushes one whole-day job for a day that is stale and also has a missing hour", async () => {
    const kit = setup();
    fill(kit.store, Date.parse(`${TODAY}T08:46:00+07:00`));
    kit.store.watermarks.delete(`${ACCOUNT}|${TODAY}|9`);

    expect(await run(kit)).toEqual({ gapHours: 1, staleDays: 1, jobs: 1 });
    expect(kit.sink.jobs[0]?.data.hours).toBeUndefined();
  });

  it("gives the regular tick time to pull an hour that has just ended", async () => {
    const kit = setup();
    const synced = Date.parse(`${TODAY}T09:46:00+07:00`);
    fill(kit.store, synced);
    expect(await run(kit, Date.parse(`${TODAY}T10:19:00+07:00`))).toMatchObject({ staleDays: 0, jobs: 0 });
    expect(await run(kit, Date.parse(`${TODAY}T10:20:00+07:00`))).toMatchObject({ staleDays: 1, jobs: 1 });
    const slowTick = { DELIVERY_TODAY_EVERY_MS: String(30 * MINUTE) };
    expect(await run(kit, Date.parse(`${TODAY}T10:34:00+07:00`), slowTick)).toMatchObject({ jobs: 0 });
    expect(await run(kit, Date.parse(`${TODAY}T10:35:00+07:00`), slowTick)).toMatchObject({ jobs: 1 });
  });

  it("still watches the last hour of yesterday after midnight", async () => {
    const kit = setup();
    const midnight = Date.parse(`${TODAY}T00:24:00+07:00`);
    fill(kit.store, Date.parse(`${YESTERDAY}T23:46:00+07:00`), midnight);

    expect(await run(kit, midnight)).toMatchObject({ staleDays: 1, jobs: 1 });
    expect(kit.sink.jobs).toMatchObject([{ queue: "delivery-hot", data: { date: YESTERDAY } }]);
  });

  it("judges a day-level day by its newest ended hour", async () => {
    const kit = setup();
    setOk(kit.store, YESTERDAY, 0, NOW, true);
    setOk(kit.store, TODAY, 0, Date.parse(`${TODAY}T09:46:00+07:00`), true);
    expect(await run(kit)).toEqual({ gapHours: 0, staleDays: 1, jobs: 1 });

    setOk(kit.store, TODAY, 0, Date.parse(`${TODAY}T10:01:00+07:00`), true);
    expect(await run(kit)).toEqual({ gapHours: 0, staleDays: 0, jobs: 0 });
  });

  it("leaves days older than T-1 to the wider scan", async () => {
    const kit = setup();
    fill(kit.store, NOW - 8 * MINUTE);
    await run(kit);
    expect(kit.store.statusOf(ACCOUNT, "2026-12-11", 5)).toBeUndefined();
    expect(kit.sink.jobs).toEqual([]);
  });

  it("does nothing for an Ad Account whose credential is no longer active", async () => {
    const kit = setup();
    kit.store.setCredentialStatus("cred-1", "error");
    expect(await run(kit)).toEqual({ gapHours: 0, staleDays: 0, jobs: 0 });
  });
});
