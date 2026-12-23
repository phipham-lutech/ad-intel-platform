import { Queue, Worker, type Job } from "bullmq";

import { opensWindow, scheduledAtOf } from "./scheduled-at";
import { connectTestRedis, describeRedis, sleep, uniqueName, waitFor } from "./testing/redis-test-kit";

import type { Redis } from "ioredis";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FALLBACK = Date.parse("2026-12-13T03:20:00Z");
const SLOT = Date.parse("2026-12-13T03:00:00Z");
const FOUR_HOUR_SLOT = Date.parse("2026-12-13T04:00:00Z");
const SECOND = 1000;

describe("scheduledAtOf", () => {
  it("reads the slot of a scheduler tick from its job id", () => {
    const job = { id: `repeat:delivery-today-schedule:${String(SLOT)}`, repeatJobKey: "delivery-today-schedule" };
    expect(scheduledAtOf(job, FALLBACK)).toBe(SLOT);
  });

  it("falls back for a job added by hand, without a job, or with an id it cannot read", () => {
    expect(scheduledAtOf(undefined, FALLBACK)).toBe(FALLBACK);
    expect(scheduledAtOf({ id: "tokens-matched-1797996614104" }, FALLBACK)).toBe(FALLBACK);
    expect(scheduledAtOf({ id: `repeat:other:${String(SLOT)}`, repeatJobKey: "mine" }, FALLBACK)).toBe(FALLBACK);
    expect(scheduledAtOf({ id: "repeat:mine:", repeatJobKey: "mine" }, FALLBACK)).toBe(FALLBACK);
    expect(scheduledAtOf({ id: "repeat:mine:12ab", repeatJobKey: "mine" }, FALLBACK)).toBe(FALLBACK);
    expect(scheduledAtOf({ repeatJobKey: "mine" }, FALLBACK)).toBe(FALLBACK);
  });
});

describe("opensWindow", () => {
  const quarter = 15 * MINUTE;

  it("opens the window on the first tick of it, also when that tick runs late inside the window", () => {
    expect(opensWindow(SLOT, SLOT, HOUR, quarter)).toBe(true);
    expect(opensWindow(SLOT, SLOT + 20 * MINUTE, HOUR, quarter)).toBe(true);
    expect(opensWindow(SLOT + 14 * MINUTE, SLOT + 50 * MINUTE, HOUR, quarter)).toBe(true);
  });

  it("does not open it on a later tick of the window", () => {
    expect(opensWindow(SLOT + quarter, SLOT + quarter, HOUR, quarter)).toBe(false);
    expect(opensWindow(SLOT + 45 * MINUTE, SLOT + 59 * MINUTE, HOUR, quarter)).toBe(false);
  });

  it("opens the next window for a tick that started after its first slot, which BullMQ then skips", () => {
    expect(opensWindow(SLOT + 45 * MINUTE, SLOT + HOUR + 2 * MINUTE, HOUR, quarter)).toBe(true);
    expect(opensWindow(SLOT + 46 * MINUTE, SLOT + HOUR + 2 * MINUTE, HOUR, quarter)).toBe(true);
    expect(opensWindow(FOUR_HOUR_SLOT - HOUR + 5 * MINUTE, FOUR_HOUR_SLOT + 7 * MINUTE, 4 * HOUR, HOUR)).toBe(true);
  });

  it("leaves the next window to its first slot when the late tick started before that slot, which still runs", () => {
    expect(opensWindow(SLOT + 46 * MINUTE, SLOT + HOUR + 30 * SECOND, HOUR, quarter)).toBe(false);
    expect(opensWindow(FOUR_HOUR_SLOT - HOUR + 5 * MINUTE, FOUR_HOUR_SLOT + 2 * MINUTE, 4 * HOUR, HOUR)).toBe(false);
    expect(opensWindow(SLOT + 31 * MINUTE, SLOT + HOUR + 2 * MINUTE, HOUR, quarter)).toBe(true);
    expect(opensWindow(SLOT + 31 * MINUTE, SLOT + HOUR, HOUR, quarter)).toBe(false);
  });
});

describeRedis("scheduledAtOf on a BullMQ job scheduler", () => {
  let redis: Redis;
  let queue: Queue;
  let worker: Worker | undefined;

  beforeAll(() => {
    redis = connectTestRedis();
    queue = new Queue(uniqueName("scheduled-at"), { connection: redis, prefix: uniqueName("bull-scheduled-at") });
  });

  afterAll(async () => {
    await worker?.close();
    await queue.obliterate({ force: true });
    await queue.close();
    redis.disconnect();
  });

  it("gives the slot a tick was due for, not when a late worker ran it, for every and cron schedules", async () => {
    await queue.upsertJobScheduler("every-schedule", { every: 1_000 }, { name: "tick", data: {} });
    await queue.upsertJobScheduler("cron-schedule", { pattern: "* * * * * *" }, { name: "tick", data: {} });
    const firstSlot = (await queue.getJobScheduler("every-schedule"))?.next;
    // No worker yet: the first ticks wait in the queue and run late.
    await sleep(1_500);
    const seen: { job: Job; ranMs: number }[] = [];
    worker = new Worker(
      queue.name,
      (job) => {
        seen.push({ job, ranMs: Date.now() });
        return Promise.resolve();
      },
      { connection: redis, prefix: queue.opts.prefix ?? "bull" },
    );
    const everyTicks = () => seen.filter((entry) => entry.job.repeatJobKey === "every-schedule");
    await waitFor(() => (everyTicks().length >= 2 ? true : undefined));

    const every = everyTicks();
    const [first, second] = every;
    expect(scheduledAtOf(first?.job, -1)).toBe(firstSlot);
    expect(first?.ranMs).toBeGreaterThan((firstSlot ?? 0) + 1_000);
    // A promoted tick has its delay zeroed and an `every` tick carries no prevMillis: only the id keeps the slot.
    expect(first?.job.delay).toBe(0);
    expect(first?.job.opts.prevMillis).toBeUndefined();
    expect((scheduledAtOf(second?.job, -1) - (firstSlot ?? 0)) % 1_000).toBe(0);

    const cron = seen.find((entry) => entry.job.repeatJobKey === "cron-schedule");
    const cronSlot = scheduledAtOf(cron?.job, -1);
    expect(cronSlot % 1_000).toBe(0);
    expect(cronSlot).toBeLessThanOrEqual(cron?.ranMs ?? 0);
  });
});
