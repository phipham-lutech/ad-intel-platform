import { Redis } from "ioredis";

import { RedisSessionStore } from "./redis-session-store";
import { hashSessionId, SESSION_IDLE_TTL_SECONDS } from "./session-store";
import { redisServerAvailable, startRedisServer } from "../testing/redis-server";

import type { RunningRedis } from "../testing/redis-server";

const available = redisServerAvailable();
const suite = available ? describe : describe.skip;

if (!available)
  console.warn("redis-server missing or local ports not bindable: RedisSessionStore integration tests are skipped");

const record = (userId: string) => ({ userId, csrfToken: "csrf-token", createdAt: "2026-12-14T08:00:00.000Z" });

suite("RedisSessionStore against a real redis-server", () => {
  let server: RunningRedis;
  let redis: Redis;
  let store: RedisSessionStore;

  beforeAll(async () => {
    server = await startRedisServer();
    redis = new Redis(server.url);
    store = new RedisSessionStore(redis);
  });

  afterAll(async () => {
    redis.disconnect();
    await server.stop();
  });

  beforeEach(async () => {
    await redis.flushall();
  });

  it("stores the session under a hashed key with a 12 hour idle ttl", async () => {
    const sessionId = await store.create(record("user-1"));
    const keys = await redis.keys("adintel:session:*");
    expect(keys).toEqual([`adintel:session:${hashSessionId(sessionId)}`]);
    expect(JSON.stringify(keys)).not.toContain(sessionId);
    expect(await redis.ttl(keys[0] ?? "")).toBeGreaterThan(SESSION_IDLE_TTL_SECONDS - 5);
    expect(SESSION_IDLE_TTL_SECONDS).toBe(43_200);
    expect(await store.get(sessionId)).toEqual(record("user-1"));
  });

  it("slides the ttl on every read and expires an idle session", async () => {
    const short = new RedisSessionStore(redis, 2);
    const sessionId = await short.create(record("user-2"));
    const key = `adintel:session:${hashSessionId(sessionId)}`;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(await short.get(sessionId)).not.toBeNull();
    expect(await redis.ttl(key)).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(await short.get(sessionId)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(await short.get(sessionId)).toBeNull();
    expect(await redis.exists(key)).toBe(0);
  }, 15_000);

  it("returns null for unknown ids and corrupted values", async () => {
    expect(await store.get("missing")).toBeNull();
    await redis.set(`adintel:session:${hashSessionId("broken")}`, "{not json");
    await redis.set(`adintel:session:${hashSessionId("shape")}`, JSON.stringify({ userId: 1 }));
    expect(await store.get("broken")).toBeNull();
    expect(await store.get("shape")).toBeNull();
  });

  it("destroys one session", async () => {
    const a = await store.create(record("user-3"));
    const b = await store.create(record("user-3"));
    await store.destroy(a);
    expect(await store.get(a)).toBeNull();
    expect(await store.get(b)).not.toBeNull();
  });

  it("destroys every session of a user except the one to keep", async () => {
    const keep = await store.create(record("user-4"));
    const other = await store.create(record("user-4"));
    const stranger = await store.create(record("user-5"));
    await store.destroyAllForUser("user-4", keep);
    expect(await store.get(keep)).not.toBeNull();
    expect(await store.get(other)).toBeNull();
    expect(await store.get(stranger)).not.toBeNull();
    await store.destroyAllForUser("user-4");
    expect(await store.get(keep)).toBeNull();
  });
});
