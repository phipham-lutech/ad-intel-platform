import {
  DEFAULT_BACKFILL_BUCKET_SHARE,
  QUEUE_DEFINITIONS,
  QUEUE_NAMES,
  QueueRegistry,
  backfillPullBudget,
  pullBudget,
  queueDefinition,
} from "./queue-registry";
import { connectTestRedis, describeRedis, uniqueName } from "./testing/redis-test-kit";

import type { QueueSchedule } from "./queue-registry";
import type { Redis } from "ioredis";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("queue definitions (spec 8.2)", () => {
  it("lists exactly the queues of the workers, including the reconciliation pair and mmp-today", () => {
    expect([...QUEUE_NAMES].sort()).toEqual(
      [
        "account-discovery",
        "ai-attributes",
        "ai-insights",
        "backfill",
        "cohort-maturity",
        "credential-check",
        "credential-recovery",
        "delivery-hot",
        "delivery-today",
        "delivery-today-check",
        "delivery-value-check",
        "reconcile-requests",
        "reconciliation",
        "delivery-stabilize",
        "enrichment-sync",
        "fx-daily",
        "gap-recovery",
        "gap-today",
        "mmp-hot",
        "mmp-today",
        "structure-sync",
        "video-facts",
      ].sort(),
    );
  });

  it("uses names BullMQ accepts (no colon)", () => {
    for (const name of QUEUE_NAMES) {
      expect(name).not.toContain(":");
    }
  });

  it.each([
    ["fx-daily", { type: "cron", pattern: "5 0 * * *", tz: "Asia/Ho_Chi_Minh" }],
    ["delivery-today-check", { type: "every", everyMs: 15 * MINUTE, offsetMs: 3 * MINUTE }],
    ["delivery-value-check", { type: "every", everyMs: 15 * MINUTE, offsetMs: 3 * MINUTE }],
    ["delivery-hot", { type: "every", everyMs: HOUR, offsetMs: 5 * MINUTE }],
    ["delivery-stabilize", { type: "every", everyMs: 4 * HOUR, offsetMs: 35 * MINUTE }],
    ["structure-sync", { type: "every", everyMs: HOUR, offsetMs: 20 * MINUTE }],
    ["cohort-maturity", { type: "cron", pattern: "0 2 * * *", tz: "Asia/Ho_Chi_Minh" }],
    ["account-discovery", { type: "every", everyMs: 6 * HOUR, offsetMs: 50 * MINUTE }],
    ["mmp-today", { type: "every", everyMs: 15 * MINUTE, offsetMs: 3 * MINUTE }],
    ["mmp-hot", { type: "every", everyMs: HOUR, offsetMs: 8 * MINUTE }],
    ["enrichment-sync", { type: "every", everyMs: 15 * MINUTE, offsetMs: 7 * MINUTE }],
    ["gap-recovery", { type: "every", everyMs: 30 * MINUTE, offsetMs: 10 * MINUTE }],
    ["gap-today", { type: "every", everyMs: 5 * MINUTE, offsetMs: 4 * MINUTE }],
    ["credential-check", { type: "every", everyMs: 5 * MINUTE }],
    ["credential-recovery", { type: "every", everyMs: 10 * MINUTE, offsetMs: 2 * MINUTE }],
    ["backfill", { type: "on-demand" }],
    ["ai-attributes", { type: "every", everyMs: 5 * MINUTE }],
    ["video-facts", { type: "every", everyMs: 5 * MINUTE }],
    ["ai-insights", { type: "after", event: "evaluation.daily-completed" }],
  ] as const)("schedules %s as in the spec", (name, schedule) => {
    expect(queueDefinition(name).schedule).toEqual(schedule);
  });

  it("gives backfill the lowest priority (largest number)", () => {
    const backfill = queueDefinition("backfill").priority;
    for (const definition of QUEUE_DEFINITIONS) {
      if (definition.name !== "backfill") {
        expect(definition.priority).toBeLessThan(backfill);
      }
    }
  });

  it("lets backfill hold at most 20% of an account token bucket by default (spec 7.5b)", () => {
    expect(DEFAULT_BACKFILL_BUCKET_SHARE).toBe(0.2);
    expect(pullBudget("backfill")).toEqual({ bucketReserveRatio: 0.8, maxConcurrency: 1 });
  });

  it("takes the backfill share of the bucket from configuration", () => {
    expect(pullBudget("backfill", 0.35)).toEqual({ bucketReserveRatio: 0.65, maxConcurrency: 1 });
    expect(backfillPullBudget(0.05).bucketReserveRatio).toBe(0.95);
  });

  it.each([0, 1, -0.1, 1.5, Number.NaN])("rejects a backfill share of %s", (share) => {
    expect(() => backfillPullBudget(share)).toThrow(/share/);
  });

  const behindToday: readonly string[] = ["delivery-hot", "delivery-stabilize", "structure-sync"];

  it("makes the older delivery days and the structure leave 40% of the bucket to delivery-today", () => {
    for (const name of QUEUE_NAMES.filter((candidate) => behindToday.includes(candidate))) {
      expect(pullBudget(name)).toEqual({ bucketReserveRatio: 0.4, maxConcurrency: null });
    }
  });

  it("lets delivery-today and every other queue use the whole bucket without a concurrency cap", () => {
    expect(pullBudget("delivery-today").bucketReserveRatio).toBe(0);
    const others = QUEUE_NAMES.filter((candidate) => candidate !== "backfill" && !behindToday.includes(candidate));
    for (const name of others) {
      expect(pullBudget(name)).toEqual({ bucketReserveRatio: 0, maxConcurrency: null });
    }
  });

  it("keeps priorities inside the BullMQ range", () => {
    for (const definition of QUEUE_DEFINITIONS) {
      expect(definition.priority).toBeGreaterThanOrEqual(1);
      expect(definition.priority).toBeLessThanOrEqual(2_097_151);
    }
  });
});

describeRedis("QueueRegistry", () => {
  let redis: Redis;
  let registry: QueueRegistry;
  const prefix = uniqueName("bull-registry");

  beforeAll(() => {
    redis = connectTestRedis();
    registry = new QueueRegistry(redis, { prefix });
  });

  afterAll(async () => {
    await registry.close();
    redis.disconnect();
  });

  it("creates queues with retry defaults of five attempts and exponential backoff with jitter", () => {
    const queue = registry.queue("delivery-hot");
    expect(queue.name).toBe("delivery-hot");
    expect(queue.defaultJobOptions).toMatchObject({
      attempts: 5,
      priority: queueDefinition("delivery-hot").priority,
      backoff: { type: "exponential" },
    });
    expect(queue.defaultJobOptions.backoff).toMatchObject({ jitter: expect.any(Number) as unknown });
  });

  it("returns the same queue instance for repeated lookups", () => {
    expect(registry.queue("fx-daily")).toBe(registry.queue("fx-daily"));
  });

  it("syncs a scheduler for every queue with a fixed schedule and none for on-demand or triggered queues", async () => {
    await registry.syncSchedulers();
    const fx = await registry.queue("fx-daily").getJobSchedulers();
    expect(fx).toHaveLength(1);
    expect(fx[0]).toMatchObject({ pattern: "5 0 * * *", tz: "Asia/Ho_Chi_Minh" });
    const hot = await registry.queue("delivery-hot").getJobSchedulers();
    expect(hot[0]).toMatchObject({ every: HOUR });
    expect(await registry.queue("backfill").getJobSchedulers()).toHaveLength(0);
    expect(await registry.queue("ai-insights").getJobSchedulers()).toHaveLength(0);
    expect((await registry.queue("ai-attributes").getJobSchedulers())[0]).toMatchObject({ every: 5 * MINUTE });
  });

  it("is idempotent when synced twice", async () => {
    await registry.syncSchedulers();
    expect(await registry.queue("fx-daily").getJobSchedulers()).toHaveLength(1);
  });

  it("removes the repeat tick of a queue that has no worker in this process", async () => {
    await registry.syncSchedulers();
    expect(await registry.queue("enrichment-sync").getJobSchedulers()).toHaveLength(1);

    await registry.syncSchedulers(["fx-daily", "delivery-hot"]);

    expect(await registry.queue("enrichment-sync").getJobSchedulers()).toHaveLength(0);
    expect(await registry.queue("ai-attributes").getJobSchedulers()).toHaveLength(0);
    expect(await registry.queue("fx-daily").getJobSchedulers()).toHaveLength(1);
    expect(await registry.queue("delivery-hot").getJobSchedulers()).toHaveLength(1);
  });

  it("puts the clocked ticks on fixed, staggered slots instead of the moment the scheduler was made", async () => {
    await registry.syncSchedulers();
    for (const definition of QUEUE_DEFINITIONS) {
      const schedule: QueueSchedule = definition.schedule;
      if (schedule.type !== "every" || schedule.offsetMs === undefined) {
        continue;
      }
      const [scheduler] = await registry.queue(definition.name).getJobSchedulers();
      expect({ queue: definition.name, slot: (scheduler?.next ?? -1) % schedule.everyMs }).toEqual({
        queue: definition.name,
        slot: schedule.offsetMs,
      });
    }
  });

  it("moves a tick made before the slots were fixed onto its slot", async () => {
    const moved = new QueueRegistry(redis, { prefix: uniqueName("bull-registry") });
    const queue = moved.queue("delivery-today");
    await queue.upsertJobScheduler("delivery-today-schedule", {
      every: 15 * MINUTE,
      startDate: Date.now() + 7 * MINUTE + 1,
    });
    await moved.syncSchedulers(["delivery-today"]);
    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect((schedulers[0]?.next ?? -1) % (15 * MINUTE)).toBe(MINUTE);
    expect(await queue.getDelayedCount()).toBe(1);
    await moved.close();
  });

  it("keeps a tick that already sits on its slot", async () => {
    const kept = new QueueRegistry(redis, { prefix: uniqueName("bull-registry") });
    await kept.syncSchedulers(["delivery-hot"]);
    const [before] = await kept.queue("delivery-hot").getJobSchedulers();
    await kept.syncSchedulers(["delivery-hot"]);
    const [after] = await kept.queue("delivery-hot").getJobSchedulers();
    expect(after?.next).toBe(before?.next);
    await kept.close();
  });

  it("ticks a queue at the interval set from the environment in place of its default", async () => {
    const custom = new QueueRegistry(redis, {
      prefix: uniqueName("bull-registry"),
      everyMs: { "delivery-today": 5 * MINUTE },
    });
    await custom.syncSchedulers(["delivery-today", "delivery-hot"]);
    const [today] = await custom.queue("delivery-today").getJobSchedulers();
    expect(today).toMatchObject({ every: 5 * MINUTE });
    expect((today?.next ?? -1) % (5 * MINUTE)).toBe(MINUTE);
    expect((await custom.queue("delivery-hot").getJobSchedulers())[0]).toMatchObject({ every: HOUR });
    await custom.close();
  });
});
