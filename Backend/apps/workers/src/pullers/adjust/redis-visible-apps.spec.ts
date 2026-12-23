import { VISIBLE_APPS_TTL_SECONDS, RedisAdjustVisibleApps } from "./redis-visible-apps";
import { appsListing } from "./testing/support";
import { connectTestRedis, describeRedis, uniqueName } from "../../runtime/testing/redis-test-kit";

import type { Redis } from "ioredis";

// Just enough of Redis for the cache logic, so it is checked without a server too.
function mapRedis(): { redis: Redis; values: Map<string, string> } {
  const values = new Map<string, string>();
  const redis = {
    get: (key: string) => Promise.resolve(values.get(key) ?? null),
    set: (key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve("OK");
    },
  } as unknown as Redis;
  return { redis, values };
}

describe("RedisAdjustVisibleApps cache", () => {
  it("lists the apps once and answers from the cache after that", async () => {
    const { redis } = mapRedis();
    const listing = appsListing(["app-a", "app-b"]);
    const store = new RedisAdjustVisibleApps(redis, { fetch: listing });
    expect(await store.visible("cred-a", "api-token-a")).toEqual(new Set(["app-a", "app-b"]));
    expect(await store.visible("cred-a", "api-token-a")).toEqual(new Set(["app-a", "app-b"]));
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("shares one listing between callers that miss the cache at the same time", async () => {
    const listing = appsListing(["app-a"]);
    const store = new RedisAdjustVisibleApps(mapRedis().redis, { fetch: listing });
    const lists = await Promise.all([1, 2, 3].map(() => store.visible("cred-a", "api-token-a")));
    expect(lists).toEqual([new Set(["app-a"]), new Set(["app-a"]), new Set(["app-a"])]);
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("caches nothing when the listing fails, so the next pull asks again", async () => {
    const { redis, values } = mapRedis();
    const failing = new RedisAdjustVisibleApps(redis, { fetch: appsListing([], 503) });
    await expect(failing.visible("cred-a", "api-token-a")).rejects.toMatchObject({ reason: "ADJUST_UNAVAILABLE" });
    expect(values.size).toBe(0);
    const listing = appsListing(["app-a"]);
    expect(await new RedisAdjustVisibleApps(redis, { fetch: listing }).visible("cred-a", "api-token-a")).toEqual(
      new Set(["app-a"]),
    );
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("lists again when the cached value is not a list of app tokens", async () => {
    const { redis, values } = mapRedis();
    values.set("adjust:visible-apps:cred-a", "{broken");
    const listing = appsListing(["app-a"]);
    expect(await new RedisAdjustVisibleApps(redis, { fetch: listing }).visible("cred-a", "api-token-a")).toEqual(
      new Set(["app-a"]),
    );
    expect(listing).toHaveBeenCalledTimes(1);
  });
});

describeRedis("RedisAdjustVisibleApps against Redis", () => {
  let redis: Redis;
  const prefix = uniqueName("adjust:visible-apps.test");

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    redis.disconnect();
  });

  it("keeps the listed app tokens under one key per credential that expires after 15 minutes", async () => {
    const listing = appsListing(["app-a", "app-b"]);
    await new RedisAdjustVisibleApps(redis, { prefix, fetch: listing }).visible("cred-a", "api-token-a");
    expect(JSON.parse((await redis.get(`${prefix}:cred-a`)) ?? "null")).toEqual(["app-a", "app-b"]);
    const ttl = await redis.ttl(`${prefix}:cred-a`);
    expect(VISIBLE_APPS_TTL_SECONDS).toBe(15 * 60);
    expect(ttl).toBeGreaterThan(VISIBLE_APPS_TTL_SECONDS - 5);
    expect(ttl).toBeLessThanOrEqual(VISIBLE_APPS_TTL_SECONDS);
  });

  it("reuses the list within its lifetime, across store instances", async () => {
    const listing = appsListing(["app-a"]);
    await new RedisAdjustVisibleApps(redis, { prefix, fetch: listing }).visible("cred-reuse", "api-token-a");
    const other = new RedisAdjustVisibleApps(redis, { prefix, fetch: listing });
    expect(await other.visible("cred-reuse", "api-token-a")).toEqual(new Set(["app-a"]));
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("keeps the list of one credential apart from that of another", async () => {
    await new RedisAdjustVisibleApps(redis, { prefix, fetch: appsListing(["app-a"]) }).visible("cred-x", "token-x");
    const listing = appsListing(["app-b"]);
    expect(await new RedisAdjustVisibleApps(redis, { prefix, fetch: listing }).visible("cred-y", "token-y")).toEqual(
      new Set(["app-b"]),
    );
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("lists the apps again once the key expires", async () => {
    const first = appsListing(["app-a"]);
    await new RedisAdjustVisibleApps(redis, { prefix, fetch: first }).visible("cred-expire", "api-token-a");
    await redis.pexpire(`${prefix}:cred-expire`, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = appsListing(["app-a", "app-c"]);
    const store = new RedisAdjustVisibleApps(redis, { prefix, fetch: second });
    expect(await store.visible("cred-expire", "api-token-a")).toEqual(new Set(["app-a", "app-c"]));
    expect(second).toHaveBeenCalledTimes(1);
  });
});
