import { PullLock, pullLockKey } from "./pull-lock";
import { connectTestRedis, describeRedis, sleep, uniqueName } from "./testing/redis-test-kit";

import type { Redis } from "ioredis";

describe("pullLockKey", () => {
  it("follows lock:pull:{platform}:{account}:{date}:{kind}", () => {
    expect(pullLockKey({ platform: "meta", accountId: "act_1", date: "2026-12-12", kind: "delivery" })).toBe(
      "lock:pull:meta:act_1:2026-12-12:delivery",
    );
  });
});

describeRedis("PullLock", () => {
  let redis: Redis;

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(() => {
    redis.disconnect();
  });

  function keyFor(): string {
    return pullLockKey({ platform: "meta", accountId: uniqueName("act"), date: "2026-12-12", kind: "delivery" });
  }

  it("grants the lock once and refuses a second holder while it is held", async () => {
    const lock = new PullLock(redis, { ttlMs: 5_000 });
    const key = keyFor();
    const first = await lock.acquire(key);
    expect(first).not.toBeNull();
    expect(await lock.acquire(key)).toBeNull();
    await first?.release();
    const again = await lock.acquire(key);
    expect(again).not.toBeNull();
    await again?.release();
  });

  it("refuses the lock even to the same owner name while it is held, and reports the holder", async () => {
    const lock = new PullLock(redis, { ttlMs: 5_000 });
    const key = keyFor();
    const first = await lock.acquire(key, "job-7:a");
    expect(first).not.toBeNull();
    expect(await lock.acquire(key, "job-7:a")).toBeNull();
    expect(await lock.holder(key)).toMatchObject({ owner: "job-7:a", remainingMs: expect.any(Number) as unknown });
    await first?.release();
    expect(await lock.holder(key)).toBeNull();
  });

  it("aborts the work signal when the heartbeat finds the lock taken by someone else", async () => {
    const lock = new PullLock(redis, { ttlMs: 5_000, heartbeatMs: 30 });
    const key = keyFor();
    const outcome = await lock.withLock(key, async (signal) => {
      await redis.set(key, "intruder");
      await sleep(150);
      return signal.aborted;
    });
    expect(outcome).toEqual({ acquired: true, value: true });
    expect(await redis.get(key)).toBe("intruder");
    await redis.del(key);
  });

  it("stores the lock with a TTL", async () => {
    const lock = new PullLock(redis, { ttlMs: 5_000 });
    const key = keyFor();
    const handle = await lock.acquire(key);
    const ttl = await redis.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(5_000);
    await handle?.release();
  });

  it("expires on its own after the TTL", async () => {
    const lock = new PullLock(redis, { ttlMs: 60, heartbeatMs: 0 });
    const key = keyFor();
    await lock.acquire(key);
    await sleep(120);
    const next = await lock.acquire(key);
    expect(next).not.toBeNull();
    await next?.release();
  });

  it("does not release a lock that now belongs to another holder", async () => {
    const lock = new PullLock(redis, { ttlMs: 60, heartbeatMs: 0 });
    const key = keyFor();
    const stale = await lock.acquire(key);
    await sleep(120);
    const current = await lock.acquire(key);
    expect(current).not.toBeNull();
    await stale?.release();
    expect(await redis.exists(key)).toBe(1);
    await current?.release();
    expect(await redis.exists(key)).toBe(0);
  });

  it("lets only one of two concurrent callers run", async () => {
    const lock = new PullLock(redis, { ttlMs: 5_000 });
    const key = keyFor();
    let runs = 0;
    const work = async (): Promise<string> => {
      runs += 1;
      await sleep(80);
      return "done";
    };
    const results = await Promise.all([lock.withLock(key, work), lock.withLock(key, work)]);
    expect(runs).toBe(1);
    expect(results.filter((result) => result.acquired)).toHaveLength(1);
    expect(results.filter((result) => !result.acquired)).toHaveLength(1);
  });

  it("releases the lock when the work throws", async () => {
    const lock = new PullLock(redis, { ttlMs: 5_000 });
    const key = keyFor();
    await expect(
      lock.withLock(key, () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await redis.exists(key)).toBe(0);
  });

  it("keeps extending the lock while long work runs past the TTL", async () => {
    const lock = new PullLock(redis, { ttlMs: 150, heartbeatMs: 40 });
    const key = keyFor();
    const outcome = await lock.withLock(key, async () => {
      await sleep(400);
      return redis.exists(key);
    });
    expect(outcome).toEqual({ acquired: true, value: 1 });
    expect(await redis.exists(key)).toBe(0);
  });
});
