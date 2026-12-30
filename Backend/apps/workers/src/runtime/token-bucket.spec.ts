import { connectTestRedis, describeRedis, sleep, uniqueName } from "./testing/redis-test-kit";
import { TokenBucketLimiter } from "./token-bucket";

import type { Redis } from "ioredis";

describeRedis("TokenBucketLimiter", () => {
  let redis: Redis;

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(() => {
    redis.disconnect();
  });

  function limiter(capacity: number, refillPerSecond: number): TokenBucketLimiter {
    return new TokenBucketLimiter(redis, { default: { capacity, refillPerSecond } });
  }

  it("allows calls up to the capacity then refuses with a retry hint", async () => {
    const bucket = limiter(3, 1);
    const account = uniqueName("act");
    for (let call = 0; call < 3; call += 1) {
      expect(await bucket.consume("meta", account)).toEqual({ allowed: true });
    }
    const refused = await bucket.consume("meta", account);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.retryAfterMs).toBeGreaterThan(0);
      expect(refused.retryAfterMs).toBeLessThanOrEqual(1_000);
    }
  });

  it("refills tokens over time", async () => {
    const bucket = limiter(1, 20);
    const account = uniqueName("act");
    expect((await bucket.consume("google", account)).allowed).toBe(true);
    expect((await bucket.consume("google", account)).allowed).toBe(false);
    await sleep(120);
    expect((await bucket.consume("google", account)).allowed).toBe(true);
  });

  it("keeps a separate bucket per Ad Account and platform", async () => {
    const bucket = limiter(1, 0.1);
    const a = uniqueName("act");
    const b = uniqueName("act");
    expect((await bucket.consume("meta", a)).allowed).toBe(true);
    expect((await bucket.consume("meta", a)).allowed).toBe(false);
    expect((await bucket.consume("meta", b)).allowed).toBe(true);
    expect((await bucket.consume("tiktok", a)).allowed).toBe(true);
  });

  it("uses the configuration of the platform when one is given", async () => {
    const bucket = new TokenBucketLimiter(redis, {
      default: { capacity: 1, refillPerSecond: 0.1 },
      meta: { capacity: 2, refillPerSecond: 0.1 },
    });
    const account = uniqueName("act");
    expect((await bucket.consume("meta", account)).allowed).toBe(true);
    expect((await bucket.consume("meta", account)).allowed).toBe(true);
    expect((await bucket.consume("meta", account)).allowed).toBe(false);
  });

  it("refuses a cost larger than the capacity as a configuration error", async () => {
    await expect(limiter(2, 1).consume("meta", uniqueName("act"), 3)).rejects.toThrow(/capacity/);
  });

  it("blocks an account for the cooldown a platform asked for, even with tokens left", async () => {
    const bucket = limiter(10, 10);
    const account = uniqueName("act");
    await bucket.block("meta", account, 150);
    const refused = await bucket.consume("meta", account);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.retryAfterMs).toBeGreaterThan(0);
      expect(refused.retryAfterMs).toBeLessThanOrEqual(150);
    }
    await sleep(200);
    expect((await bucket.consume("meta", account)).allowed).toBe(true);
  });

  it("blocks every account of a quota group, and no other", async () => {
    const bucket = limiter(10, 10);
    const [a, b, outsider] = [uniqueName("act"), uniqueName("act"), uniqueName("act")];
    const quotaGroup = uniqueName("project");
    await bucket.blockGroup("google", quotaGroup, 300);
    for (const account of [a, b]) {
      expect(await bucket.consume("google", account, 1, { quota: { group: quotaGroup, operations: 1 } })).toMatchObject(
        {
          allowed: false,
          reason: "blocked",
        },
      );
    }
    expect(
      (await bucket.consume("google", outsider, 1, { quota: { group: uniqueName("project"), operations: 1 } })).allowed,
    ).toBe(true);
    expect((await bucket.consume("google", outsider)).allowed).toBe(true);
    await sleep(350);
    expect((await bucket.consume("google", a, 1, { quota: { group: quotaGroup, operations: 1 } })).allowed).toBe(true);
  });

  it("keeps the longest wait of a quota group and reports the longer of the two blocks", async () => {
    const bucket = limiter(10, 10);
    const account = uniqueName("act");
    const quotaGroup = uniqueName("project");
    await bucket.blockGroup("google", quotaGroup, 60_000);
    await bucket.blockGroup("google", quotaGroup, 1_000);
    await bucket.block("google", account, 2_000);
    const refused = await bucket.consume("google", account, 1, { quota: { group: quotaGroup, operations: 1 } });
    expect(refused).toMatchObject({ allowed: false, reason: "blocked" });
    if (!refused.allowed) {
      expect(refused.retryAfterMs).toBeGreaterThan(50_000);
    }
  });

  it("tells a platform cooldown apart from an empty bucket", async () => {
    const bucket = limiter(1, 0.1);
    const account = uniqueName("act");
    await bucket.consume("meta", account);
    expect(await bucket.consume("meta", account)).toMatchObject({ allowed: false, reason: "empty" });
    await bucket.block("meta", account, 500);
    expect(await bucket.consume("meta", account)).toMatchObject({ allowed: false, reason: "blocked" });
  });

  it("makes a caller with a reserve leave that share of the bucket to other callers", async () => {
    const bucket = limiter(4, 0.01);
    const account = uniqueName("act");
    expect((await bucket.consume("meta", account, 1, { reserveRatio: 0.5 })).allowed).toBe(true);
    expect((await bucket.consume("meta", account, 1, { reserveRatio: 0.5 })).allowed).toBe(true);
    const refused = await bucket.consume("meta", account, 1, { reserveRatio: 0.5 });
    expect(refused).toMatchObject({ allowed: false, reason: "empty" });
    expect((await bucket.consume("meta", account)).allowed).toBe(true);
    expect((await bucket.consume("meta", account)).allowed).toBe(true);
    expect((await bucket.consume("meta", account)).allowed).toBe(false);
  });

  it("shrinks the reserve so a full bucket still serves a cost up to its capacity", async () => {
    expect(await limiter(2, 0.01).consume("meta", uniqueName("act"), 2, { reserveRatio: 0.5 })).toEqual({
      allowed: true,
    });
  });

  it("refuses a reserve ratio outside [0, 1) as a configuration error", async () => {
    await expect(limiter(2, 1).consume("meta", uniqueName("act"), 1, { reserveRatio: 1 })).rejects.toThrow(/reserve/);
  });

  describe("with a known daily quota of 10 operations", () => {
    const daily = () =>
      new TokenBucketLimiter(redis, { default: { capacity: 100, refillPerSecond: 100 } }, { google: 10 });
    const spend = (on: TokenBucketLimiter, group: string, options: { background?: boolean; operations?: number }) =>
      on.consume("google", uniqueName("act"), 1, {
        background: options.background ?? false,
        quota: { group, operations: options.operations ?? 1 },
      });

    it("stops background work at 80% and leaves the rest to today, across the accounts of a group", async () => {
      const bucket = daily();
      const group = uniqueName("project");
      for (let call = 0; call < 8; call += 1) {
        expect((await spend(bucket, group, { background: call % 2 === 0 })).allowed).toBe(true);
      }
      expect(await spend(bucket, group, { background: true })).toEqual({
        allowed: false,
        retryAfterMs: 30 * 60_000,
        reason: "reserved",
      });
      expect((await spend(bucket, group, {})).allowed).toBe(true);
      expect((await spend(bucket, uniqueName("project"), { background: true })).allowed).toBe(true);
    });

    it("lets a background search finish its next pages, which cost nothing", async () => {
      const bucket = daily();
      const group = uniqueName("project");
      expect((await spend(bucket, group, { operations: 8 })).allowed).toBe(true);
      expect((await spend(bucket, group, { background: true, operations: 0 })).allowed).toBe(true);
    });

    it("forgets what was spent more than a day ago", async () => {
      const bucket = daily();
      const group = uniqueName("project");
      const key = `ratelimit:spent:google:${group}`;
      const slot = Math.floor(Date.now() / 900_000);
      await redis.hset(key, String(slot - 98), "9", String(slot - 90), "7");
      expect((await spend(bucket, group, { background: true })).allowed).toBe(true);
      expect(await redis.hexists(key, String(slot - 98))).toBe(0);
      expect(await spend(bucket, group, { background: true })).toMatchObject({ reason: "reserved" });
    });

    it("does not count for a platform without a known quota", async () => {
      const bucket = limiter(100, 100);
      const group = uniqueName("project");
      expect((await spend(bucket, group, { operations: 50_000 })).allowed).toBe(true);
      expect((await spend(bucket, group, { background: true })).allowed).toBe(true);
    });
  });

  it("holds only the background work of a quota group", async () => {
    const bucket = limiter(10, 10);
    const account = uniqueName("act");
    const quota = { group: uniqueName("project"), operations: 1 };
    await bucket.holdBackground("google", quota.group, 60_000);
    expect(await bucket.consume("google", account, 1, { quota, background: true })).toMatchObject({
      allowed: false,
      reason: "reserved",
    });
    expect((await bucket.consume("google", account, 1, { quota })).allowed).toBe(true);
  });
});
