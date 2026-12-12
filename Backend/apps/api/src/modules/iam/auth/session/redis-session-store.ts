import { z } from "zod";

import { hashSessionId, newSessionId, SESSION_IDLE_TTL_SECONDS } from "./session-store";

import type { SessionRecord, SessionStore } from "./session-store";
import type { Redis } from "ioredis";

const recordSchema = z.object({ userId: z.string().min(1), csrfToken: z.string().min(1), createdAt: z.string() });

const KEY_PREFIX = "adintel:session:";
const USER_PREFIX = "adintel:user-sessions:";

export class RedisSessionStore implements SessionStore {
  constructor(
    private readonly redis: Redis,
    private readonly idleTtlSeconds: number = SESSION_IDLE_TTL_SECONDS,
  ) {}

  async create(record: SessionRecord): Promise<string> {
    const sessionId = newSessionId();
    const key = KEY_PREFIX + hashSessionId(sessionId);
    const userKey = USER_PREFIX + record.userId;
    await this.redis
      .multi()
      .set(key, JSON.stringify(record), "EX", this.idleTtlSeconds)
      .sadd(userKey, key)
      .expire(userKey, this.idleTtlSeconds)
      .exec();
    return sessionId;
  }

  async get(sessionId: string): Promise<SessionRecord | null> {
    const raw = await this.redis.getex(KEY_PREFIX + hashSessionId(sessionId), "EX", this.idleTtlSeconds);
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const result = recordSchema.safeParse(parsed);
    if (!result.success) return null;
    await this.redis.expire(USER_PREFIX + result.data.userId, this.idleTtlSeconds);
    return result.data;
  }

  async destroy(sessionId: string): Promise<void> {
    const key = KEY_PREFIX + hashSessionId(sessionId);
    const raw = await this.redis.get(key);
    const pipeline = this.redis.multi().del(key);
    const parsed = raw === null ? null : safeParse(raw);
    if (parsed) pipeline.srem(USER_PREFIX + parsed.userId, key);
    await pipeline.exec();
  }

  async destroyAllForUser(userId: string, exceptSessionId?: string): Promise<void> {
    const userKey = USER_PREFIX + userId;
    const keep = exceptSessionId === undefined ? undefined : KEY_PREFIX + hashSessionId(exceptSessionId);
    const keys = (await this.redis.smembers(userKey)).filter((key) => key !== keep);
    if (keys.length === 0) return;
    await this.redis
      .multi()
      .del(...keys)
      .srem(userKey, ...keys)
      .exec();
  }
}

function safeParse(raw: string): SessionRecord | null {
  try {
    const result = recordSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
