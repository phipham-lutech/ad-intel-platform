import { eventsV1 } from "@adintel/contracts";

import { RedisCohortBatchEvents } from "./redis-events";
import { ANDROID_APP_ID, IOS_APP_ID } from "./testing/fixtures";
import { connectTestRedis, describeRedis, uniqueName } from "../../runtime/testing/redis-test-kit";

import type { CohortBatchNotice } from "./ports";
import type { Redis } from "ioredis";

const NOTICE: CohortBatchNotice = {
  batch: "cohort_maturity",
  batchDate: "2026-12-13",
  installDates: { from: "2026-10-14", to: "2026-12-05" },
  appIds: [ANDROID_APP_ID, IOS_APP_ID],
};
const NOW = new Date("2026-12-12T19:00:05Z");

interface EvalCall {
  script: string;
  keys: string[];
  args: string[];
}

function scriptedRedis(replies: (string | null)[]): { redis: Redis; calls: EvalCall[] } {
  const calls: EvalCall[] = [];
  const redis = {
    eval: (script: string, numKeys: number, ...rest: (string | number)[]) => {
      calls.push({
        script,
        keys: rest.slice(0, numKeys).map(String),
        args: rest.slice(numKeys).map(String),
      });
      return Promise.resolve(replies.shift() ?? null);
    },
  } as unknown as Redis;
  return { redis, calls };
}

describe("RedisCohortBatchEvents payload", () => {
  it("writes a cohort.batch.completed event that follows events.v1", async () => {
    const { redis, calls } = scriptedRedis(["1700000000000-0"]);
    const status = await new RedisCohortBatchEvents(redis, "events", () => NOW).publishCompleted(NOTICE);

    expect(status).toBe("published");
    const call = calls[0];
    expect(call?.keys[1]).toBe("events");
    const event = eventsV1.Event.parse(JSON.parse(call?.args[2] ?? "null"));
    expect(event).toEqual({
      schema_version: 1,
      type: "cohort.batch.completed",
      event_id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ) as string,
      occurred_at: "2026-12-12T19:00:05.000Z",
      batch: "cohort_maturity",
      install_dates: { from: "2026-10-14", to: "2026-12-05" },
      app_ids: [ANDROID_APP_ID, IOS_APP_ID],
    });
  });

  it("derives the event id and the once-per-day key from the batch and its day only", async () => {
    const first = scriptedRedis(["1-0"]);
    const second = scriptedRedis(["1-0"]);
    const other = scriptedRedis(["1-0"]);
    await new RedisCohortBatchEvents(first.redis, "events", () => NOW).publishCompleted(NOTICE);
    await new RedisCohortBatchEvents(second.redis, "events", () => new Date("2026-12-12T20:00:00Z")).publishCompleted({
      ...NOTICE,
      appIds: [ANDROID_APP_ID],
    });
    await new RedisCohortBatchEvents(other.redis, "events", () => NOW).publishCompleted({
      ...NOTICE,
      batchDate: "2026-12-14",
    });
    const idOf = (call?: EvalCall): unknown => (JSON.parse(call?.args[2] ?? "{}") as { event_id: string }).event_id;
    expect(first.calls[0]?.keys[0]).toBe(second.calls[0]?.keys[0]);
    expect(idOf(first.calls[0])).toBe(idOf(second.calls[0]));
    expect(first.calls[0]?.keys[0]).not.toBe(other.calls[0]?.keys[0]);
    expect(idOf(first.calls[0])).not.toBe(idOf(other.calls[0]));
  });

  it("reports a duplicate when the guard key already exists", async () => {
    const { redis } = scriptedRedis([null]);
    expect(await new RedisCohortBatchEvents(redis, "events", () => NOW).publishCompleted(NOTICE)).toBe("duplicate");
  });

  it("refuses more apps than the contract allows", async () => {
    const { redis, calls } = scriptedRedis(["1-0"]);
    const appIds = Array.from(
      { length: 501 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    await expect(
      new RedisCohortBatchEvents(redis, "events", () => NOW).publishCompleted({ ...NOTICE, appIds }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describeRedis("RedisCohortBatchEvents against Redis", () => {
  let redis: Redis;
  const stream = uniqueName("events.test");

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(async () => {
    const keys = await redis.keys(`${stream}*`);
    await redis.del(stream, ...keys);
    redis.disconnect();
  });

  it("adds exactly one entry per batch and day, however many times it is asked", async () => {
    const guardPrefix = uniqueName("emitted");
    const events = new RedisCohortBatchEvents(redis, stream, () => NOW, { guardPrefix });
    const outcomes = await Promise.all([1, 2, 3, 4].map(() => events.publishCompleted(NOTICE)));
    expect(outcomes.filter((outcome) => outcome === "published")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === "duplicate")).toHaveLength(3);
    expect(await redis.xlen(stream)).toBe(1);

    const [entry] = await redis.xrange(stream, "-", "+");
    const payload = entry?.[1][1] ?? "null";
    expect(eventsV1.CohortBatchCompleted.parse(JSON.parse(payload))).toMatchObject({ batch: "cohort_maturity" });

    await events.publishCompleted({ ...NOTICE, batchDate: "2026-12-14" });
    expect(await redis.xlen(stream)).toBe(2);
    await redis.del(...(await redis.keys(`${guardPrefix}*`)));
  });
});
