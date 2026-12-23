import { VISIBLE_APPS_MIN_AGE_SECONDS, VISIBLE_APPS_TTL_SECONDS, RedisAdjustVisibleApps } from "./redis-visible-apps";
import { appsListing, appsListings } from "./testing/support";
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

  it("lists again when the cached list carries no listing time, as lists cached before it did", async () => {
    const { redis, values } = mapRedis();
    values.set("adjust:visible-apps:cred-a", JSON.stringify(["app-a"]));
    const listing = appsListing(["app-a", "app-b"]);
    expect(await new RedisAdjustVisibleApps(redis, { fetch: listing }).visible("cred-a", "api-token-a")).toEqual(
      new Set(["app-a", "app-b"]),
    );
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("lists again when the cached value is broken", async () => {
    const { redis, values } = mapRedis();
    values.set("adjust:visible-apps:cred-a", "{broken");
    const listing = appsListing(["app-a"]);
    expect(await new RedisAdjustVisibleApps(redis, { fetch: listing }).visible("cred-a", "api-token-a")).toEqual(
      new Set(["app-a"]),
    );
    expect(listing).toHaveBeenCalledTimes(1);
  });
});

describe("RedisAdjustVisibleApps fresh list", () => {
  function clock(): { now: () => number; advance: (ms: number) => void } {
    let at = Date.parse("2026-12-23T03:00:00Z");
    return { now: () => at, advance: (ms) => (at += ms) };
  }

  it("answers from the cache while the list is younger than the minimum age", async () => {
    const time = clock();
    const listing = appsListings(["app-a"], ["app-b"]);
    const store = new RedisAdjustVisibleApps(mapRedis().redis, { fetch: listing, now: time.now });
    await store.visible("cred-a", "api-token-a");
    time.advance(VISIBLE_APPS_MIN_AGE_SECONDS * 1000 - 1);
    expect(await store.fresh("cred-a", "api-token-a")).toEqual(new Set(["app-a"]));
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it("lists again once the list reaches the minimum age, and keeps the new list for every later read", async () => {
    const time = clock();
    const listing = appsListings(["app-a", "app-b"], ["app-a"]);
    const store = new RedisAdjustVisibleApps(mapRedis().redis, { fetch: listing, now: time.now });
    await store.visible("cred-a", "api-token-a");
    time.advance(VISIBLE_APPS_MIN_AGE_SECONDS * 1000);
    expect(await store.fresh("cred-a", "api-token-a")).toEqual(new Set(["app-a"]));
    expect(await store.fresh("cred-a", "api-token-a")).toEqual(new Set(["app-a"]));
    expect(await store.visible("cred-a", "api-token-a")).toEqual(new Set(["app-a"]));
    expect(listing).toHaveBeenCalledTimes(2);
  });

  it("shares one listing between the pulls of a burst that all ask for a fresh list", async () => {
    const time = clock();
    const listing = appsListings(["app-a", "app-b"], ["app-a"]);
    const store = new RedisAdjustVisibleApps(mapRedis().redis, { fetch: listing, now: time.now });
    await store.visible("cred-a", "api-token-a");
    time.advance(5 * 60 * 1000);
    const lists = await Promise.all([1, 2, 3].map(() => store.fresh("cred-a", "api-token-a")));
    expect(lists).toEqual([new Set(["app-a"]), new Set(["app-a"]), new Set(["app-a"])]);
    expect(listing).toHaveBeenCalledTimes(2);
  });

  it("throws when the listing fails and keeps the list it had", async () => {
    const time = clock();
    const { redis, values } = mapRedis();
    const store = new RedisAdjustVisibleApps(redis, { fetch: appsListings(["app-a"], 503), now: time.now });
    await store.visible("cred-a", "api-token-a");
    const kept = values.get("adjust:visible-apps:cred-a");
    time.advance(5 * 60 * 1000);
    await expect(store.fresh("cred-a", "api-token-a")).rejects.toMatchObject({ reason: "ADJUST_UNAVAILABLE" });
    expect(values.get("adjust:visible-apps:cred-a")).toBe(kept);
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

  it("keeps the listed app tokens and their listing time under one key per credential for 15 minutes", async () => {
    const listing = appsListing(["app-a", "app-b"]);
    const before = Date.now();
    await new RedisAdjustVisibleApps(redis, { prefix, fetch: listing }).visible("cred-a", "api-token-a");
    const stored = JSON.parse((await redis.get(`${prefix}:cred-a`)) ?? "null") as { apps: string[]; listedAt: number };
    expect(stored.apps).toEqual(["app-a", "app-b"]);
    expect(stored.listedAt).toBeGreaterThanOrEqual(before);
    expect(stored.listedAt).toBeLessThanOrEqual(Date.now());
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

  it("lets a recent listing of one worker answer the fresh list of another", async () => {
    await new RedisAdjustVisibleApps(redis, { prefix, fetch: appsListing(["app-a"]) }).visible("cred-f", "token-f");
    const listing = appsListing(["app-b"]);
    expect(await new RedisAdjustVisibleApps(redis, { prefix, fetch: listing }).fresh("cred-f", "token-f")).toEqual(
      new Set(["app-a"]),
    );
    expect(listing).not.toHaveBeenCalled();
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
