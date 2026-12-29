import { Logger } from "@nestjs/common";
import { Redis } from "ioredis";

import { ACCESS_CACHE_TTL_SECONDS, RedisAccessCache } from "./redis-access-cache";
import { describeAccessCacheContract } from "./testing/access-cache-contract";
import { redisServerAvailable, startRedisServer } from "../auth/testing/redis-server";

import type { AccessSnapshot } from "./access-context";
import type { RunningRedis } from "../auth/testing/redis-server";

const available = redisServerAvailable();

if (!available) {
  console.warn("redis-server missing or local ports not bindable: RedisAccessCache integration tests are skipped");
}

const SNAPSHOT: AccessSnapshot = { superAdmin: false, permissions: ["overview.view"], allApps: true, appIds: [] };

(available ? describe : describe.skip)("RedisAccessCache against a real redis-server", () => {
  let server: RunningRedis;
  let redis: Redis;
  let second: Redis;

  beforeAll(async () => {
    server = await startRedisServer();
    redis = new Redis(server.url);
    second = new Redis(server.url);
  });

  afterAll(async () => {
    redis.disconnect();
    second.disconnect();
    await server.stop();
  });

  beforeEach(async () => {
    await redis.flushall();
  });

  describeAccessCacheContract("redis", async () => {
    await redis.flushall();
    return { cache: new RedisAccessCache(redis), sibling: new RedisAccessCache(second) };
  });

  it("stores the entry under a versioned key with a 15 minute ttl", async () => {
    await new RedisAccessCache(redis).load("user-1", () => Promise.resolve(SNAPSHOT));
    const keys = await redis.keys("adintel:access:v2:entry:*");
    expect(keys).toEqual(["adintel:access:v2:entry:user-1"]);
    const ttl = await redis.ttl("adintel:access:v2:entry:user-1");
    expect(ttl).toBeGreaterThan(ACCESS_CACHE_TTL_SECONDS - 5);
    expect(ttl).toBeLessThanOrEqual(ACCESS_CACHE_TTL_SECONDS);
  });

  it("falls back to the loader when the cached entry is corrupt", async () => {
    await redis.set("adintel:access:v2:entry:user-1", "{not json");
    const loader = jest.fn(() => Promise.resolve(SNAPSHOT));
    expect(await new RedisAccessCache(redis).load("user-1", loader)).toEqual(SNAPSHOT);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("ignores permission keys in the cached entry that are not in the catalog", async () => {
    await redis.set(
      "adintel:access:v2:entry:user-1",
      JSON.stringify({
        tag: "0.0",
        snapshot: { superAdmin: false, permissions: ["overview.view", "legacy.thing"], allApps: true, appIds: [] },
      }),
    );
    const cached = await new RedisAccessCache(redis).load("user-1", () => Promise.resolve(null));
    expect(cached?.permissions).toEqual(["overview.view"]);
  });

  it("serves the database result when redis fails, and reports a failed invalidation", async () => {
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const failing = () => Promise.reject(new Error("redis down"));
    const cache = new RedisAccessCache({ mget: failing, set: failing, incr: failing });
    expect(await cache.load("user-1", () => Promise.resolve(SNAPSHOT))).toEqual(SNAPSHOT);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("redis down"));
    await expect(cache.invalidateUser("user-1")).rejects.toThrow("redis down");
    await expect(cache.invalidateAll()).rejects.toThrow("redis down");
    warn.mockRestore();
  });

  it("still returns the database result when only the cache write fails", async () => {
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const cache = new RedisAccessCache({
      mget: () => Promise.resolve([null, null, null]),
      set: () => Promise.reject(new Error("write failed")),
      incr: () => Promise.resolve(1),
    });
    expect(await cache.load("user-1", () => Promise.resolve(SNAPSHOT))).toEqual(SNAPSHOT);
    warn.mockRestore();
  });
});
