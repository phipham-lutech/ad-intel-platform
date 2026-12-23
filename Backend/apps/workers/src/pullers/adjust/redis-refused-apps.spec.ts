import { REFUSED_APP_TTL_SECONDS, RedisAdjustRefusedApps } from "./redis-refused-apps";
import { connectTestRedis, describeRedis, uniqueName } from "../../runtime/testing/redis-test-kit";

import type { Redis } from "ioredis";

describe("RedisAdjustRefusedApps without apps", () => {
  it("does not touch Redis for an empty list", async () => {
    const redis = {} as unknown as Redis;
    const store = new RedisAdjustRefusedApps(redis);
    expect(await store.refused("cred-a", [])).toEqual(new Set());
    await store.remember("cred-a", []);
  });
});

describeRedis("RedisAdjustRefusedApps against Redis", () => {
  let redis: Redis;
  const prefix = uniqueName("adjust:refused-app.test");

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

  it("reports the remembered apps among those asked, and only those", async () => {
    const store = new RedisAdjustRefusedApps(redis, { prefix });
    await store.remember("cred-a", ["app-b", "app-d"]);
    expect(await store.refused("cred-a", ["app-a", "app-b", "app-c", "app-d"])).toEqual(new Set(["app-b", "app-d"]));
    expect(await store.refused("cred-a", ["app-a"])).toEqual(new Set());
  });

  it("keeps the apps of one credential apart from those of another", async () => {
    const store = new RedisAdjustRefusedApps(redis, { prefix });
    await store.remember("cred-a", ["app-scoped"]);
    expect(await store.refused("cred-b", ["app-scoped"])).toEqual(new Set());
  });

  it("keeps one key per app token that expires after six hours by default", async () => {
    await new RedisAdjustRefusedApps(redis, { prefix }).remember("cred-a", ["app-ttl"]);
    const ttl = await redis.ttl(`${prefix}:cred-a:app-ttl`);
    expect(REFUSED_APP_TTL_SECONDS).toBe(6 * 60 * 60);
    expect(ttl).toBeGreaterThan(REFUSED_APP_TTL_SECONDS - 5);
    expect(ttl).toBeLessThanOrEqual(REFUSED_APP_TTL_SECONDS);
  });

  it("forgets an app once its key expires", async () => {
    const store = new RedisAdjustRefusedApps(redis, { prefix, ttlSeconds: 1 });
    await store.remember("cred-a", ["app-short"]);
    expect(await store.refused("cred-a", ["app-short"])).toEqual(new Set(["app-short"]));
    await redis.pexpire(`${prefix}:cred-a:app-short`, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await store.refused("cred-a", ["app-short"])).toEqual(new Set());
  });

  it("starts the window again when an app is refused again", async () => {
    const store = new RedisAdjustRefusedApps(redis, { prefix });
    await store.remember("cred-a", ["app-again"]);
    await redis.expire(`${prefix}:cred-a:app-again`, 10);
    await store.remember("cred-a", ["app-again"]);
    expect(await redis.ttl(`${prefix}:cred-a:app-again`)).toBeGreaterThan(10);
  });
});
