import { REFUSED_APP_TTL_SECONDS, RedisAdjustRefusedApps } from "./redis-refused-apps";
import { connectTestRedis, describeRedis, uniqueName } from "../../runtime/testing/redis-test-kit";

import type { Redis } from "ioredis";

describe("RedisAdjustRefusedApps without apps", () => {
  it("does not touch Redis for an empty list", async () => {
    const redis = {} as unknown as Redis;
    const store = new RedisAdjustRefusedApps(redis);
    expect(await store.refused([])).toEqual(new Set());
    await store.remember([]);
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
    await store.remember(["app-b", "app-d"]);
    expect(await store.refused(["app-a", "app-b", "app-c", "app-d"])).toEqual(new Set(["app-b", "app-d"]));
    expect(await store.refused(["app-a"])).toEqual(new Set());
  });

  it("keeps one key per app token that expires after six hours by default", async () => {
    await new RedisAdjustRefusedApps(redis, { prefix }).remember(["app-ttl"]);
    const ttl = await redis.ttl(`${prefix}:app-ttl`);
    expect(REFUSED_APP_TTL_SECONDS).toBe(6 * 60 * 60);
    expect(ttl).toBeGreaterThan(REFUSED_APP_TTL_SECONDS - 5);
    expect(ttl).toBeLessThanOrEqual(REFUSED_APP_TTL_SECONDS);
  });

  it("forgets an app once its key expires", async () => {
    const store = new RedisAdjustRefusedApps(redis, { prefix, ttlSeconds: 1 });
    await store.remember(["app-short"]);
    expect(await store.refused(["app-short"])).toEqual(new Set(["app-short"]));
    await redis.pexpire(`${prefix}:app-short`, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await store.refused(["app-short"])).toEqual(new Set());
  });

  it("starts the window again when an app is refused again", async () => {
    const store = new RedisAdjustRefusedApps(redis, { prefix });
    await store.remember(["app-again"]);
    await redis.expire(`${prefix}:app-again`, 10);
    await store.remember(["app-again"]);
    expect(await redis.ttl(`${prefix}:app-again`)).toBeGreaterThan(10);
  });
});
