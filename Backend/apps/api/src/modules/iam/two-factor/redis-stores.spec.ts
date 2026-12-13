import { Redis } from "ioredis";

import { FACTOR_WINDOW_SECONDS, MAX_FACTOR_ATTEMPTS, RedisTwoFactorStore } from "./two-factor-store";
import { redisServerAvailable, startRedisServer } from "../auth/testing/redis-server";
import { RedisStepUpStore, STEP_UP_TTL_SECONDS } from "../step-up/step-up.store";

import type { RunningRedis } from "../auth/testing/redis-server";

const available = redisServerAvailable();
const suite = available ? describe : describe.skip;

if (!available) console.warn("redis-server missing or local ports not bindable: 2FA redis store tests are skipped");

const NOW = new Date("2026-12-14T08:00:00.000Z");

suite("2FA and step-up stores against a real redis-server", () => {
  let server: RunningRedis;
  let redis: Redis;

  beforeAll(async () => {
    server = await startRedisServer();
    redis = new Redis(server.url);
  });

  afterAll(async () => {
    redis.disconnect();
    await server.stop();
  });

  beforeEach(async () => {
    await redis.flushall();
  });

  it("claims a time step once per user", async () => {
    const store = new RedisTwoFactorStore(redis);
    expect(await store.claimStep("u1", 100)).toBe(true);
    expect(await store.claimStep("u1", 100)).toBe(false);
    expect(await store.claimStep("u1", 101)).toBe(true);
    expect(await store.claimStep("u2", 100)).toBe(true);
    expect(await redis.ttl("adintel:totp-used:u1:100")).toBeGreaterThan(0);
  });

  it("allows 5 attempts in a window, refuses the rest even in parallel, and resets when cleared", async () => {
    const store = new RedisTwoFactorStore(redis);
    const results = await Promise.all(Array.from({ length: 30 }, () => store.reserveAttempt("u1", NOW)));
    expect(results.filter((result) => result.allowed)).toHaveLength(MAX_FACTOR_ATTEMPTS);
    for (const result of results) {
      if (result.allowed) continue;
      expect(result.retryAt.getTime()).toBeGreaterThan(NOW.getTime());
      expect(result.retryAt.getTime()).toBeLessThanOrEqual(NOW.getTime() + FACTOR_WINDOW_SECONDS * 1000);
    }
    expect(await redis.ttl("adintel:factor-attempts:u1")).toBeGreaterThan(0);
    await store.clearAttempts("u1");
    expect(await store.reserveAttempt("u1", NOW)).toEqual({ allowed: true });
  });

  it("keeps a step-up grant per session under a hashed key", async () => {
    const store = new RedisStepUpStore(redis);
    expect(await store.get("sid-1")).toBeNull();
    const expiresAt = new Date(NOW.getTime() + STEP_UP_TTL_SECONDS * 1000);
    await store.grant("sid-1", expiresAt);
    expect(await store.get("sid-1")).toEqual(expiresAt);
    expect(await store.get("sid-2")).toBeNull();
    const keys = await redis.keys("adintel:step-up:*");
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain("sid-1");
    expect(await redis.ttl(keys[0] ?? "")).toBeGreaterThan(0);
  });
});
