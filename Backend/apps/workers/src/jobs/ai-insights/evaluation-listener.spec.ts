import { randomUUID } from "node:crypto";

import { EVALUATION_LISTENER_GROUP, startEvaluationListener, type EvaluationListener } from "./evaluation-listener";
import { connectTestRedis, describeRedis, sleep, uniqueName, waitFor } from "../../runtime/testing/redis-test-kit";

import type { Redis } from "ioredis";

const DAY = "2026-12-14";

function completed(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    type: "evaluation.daily-completed",
    event_id: randomUUID(),
    occurred_at: "2026-12-14T20:05:00.000Z",
    eval_date: DAY,
    app_ids: [randomUUID()],
    ...overrides,
  };
}

describeRedis("startEvaluationListener", () => {
  let redis: Redis;
  let stream: string;
  let listeners: EvaluationListener[];
  let warnings: string[];

  beforeEach(() => {
    redis = connectTestRedis();
    stream = uniqueName("events");
    listeners = [];
    warnings = [];
  });

  afterEach(async () => {
    await Promise.all(listeners.map((listener) => listener.close()));
    await redis.del(stream);
    await redis.quit();
  });

  const publish = (payload: unknown): Promise<string | null> =>
    redis.xadd(stream, "*", "payload", typeof payload === "string" ? payload : JSON.stringify(payload));

  function listen(add: jest.Mock): EvaluationListener {
    const logger = { info: () => undefined, warn: (message: string) => warnings.push(message) };
    const listener = startEvaluationListener({ redis, queue: { add }, logger, stream, blockMs: 50, retryMs: 20 });
    listeners.push(listener);
    return listener;
  }

  // Everything published was delivered to the group and acknowledged.
  const drained = (count: number): Promise<true> =>
    waitFor(async () => {
      const groups = (await redis.xinfo("GROUPS", stream).catch(() => [])) as unknown[][];
      const group = groups[0];
      if (group === undefined) return undefined;
      const value = (name: string): unknown => group[group.indexOf(name) + 1];
      return value("entries-read") === count && value("pending") === 0 ? true : undefined;
    });

  it("queues one job for the evaluated day, also for an event published before it started", async () => {
    const add = jest.fn(() => Promise.resolve({}));
    const event = completed();
    await publish(event);

    listen(add);
    await drained(1);

    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      "ai-insights",
      { computed_on: DAY },
      { jobId: `evaluation-${String(event.event_id)}` },
    );
  });

  it("acknowledges other events and unreadable ones without queueing anything", async () => {
    const add = jest.fn(() => Promise.resolve({}));
    await publish({ type: "cohort.batch.completed" });
    await publish("not json");
    await publish(completed({ eval_date: "yesterday" }));

    listen(add);
    await drained(3);

    expect(add).not.toHaveBeenCalled();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("does not match the contract");
  });

  it("tries an event again when its job could not be stored", async () => {
    const add = jest.fn(() => Promise.resolve({})).mockRejectedValueOnce(new Error("redis is away"));
    await publish(completed());

    listen(add);
    await drained(1);

    expect(add).toHaveBeenCalledTimes(2);
    expect(warnings).toEqual([expect.stringContaining("redis is away")]);
  });

  it("takes over what a stopped process read but did not acknowledge", async () => {
    await redis.xgroup("CREATE", stream, EVALUATION_LISTENER_GROUP, "0", "MKSTREAM");
    await publish(completed());
    await redis.xreadgroup("GROUP", EVALUATION_LISTENER_GROUP, "workers", "COUNT", 1, "STREAMS", stream, ">");
    const add = jest.fn(() => Promise.resolve({}));

    listen(add);
    await drained(1);

    expect(add).toHaveBeenCalledTimes(1);
  });

  it("creates the group again when the stream is lost", async () => {
    const add = jest.fn(() => Promise.resolve({}));
    await publish(completed());
    listen(add);
    await drained(1);

    await redis.del(stream);
    await publish(completed());
    await waitFor(() => (add.mock.calls.length === 2 ? true : undefined));
  });

  it("stops reading on close, without a warning", async () => {
    const add = jest.fn(() => Promise.resolve({}));
    const listener = listen(add);
    await sleep(100);

    await listener.close();
    await publish(completed());
    await sleep(100);

    expect(add).not.toHaveBeenCalled();
    expect(warnings).toEqual([]);
  });
});
