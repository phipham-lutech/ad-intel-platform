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
});
