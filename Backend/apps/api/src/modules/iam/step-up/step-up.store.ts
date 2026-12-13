import { hashSessionId } from "../auth/session/session-store";

import type { Redis } from "ioredis";

export const STEP_UP_STORE = Symbol("STEP_UP_STORE");

export const STEP_UP_TTL_SECONDS = 10 * 60;

const KEY_PREFIX = "adintel:step-up:";

export interface StepUpStore {
  grant(sessionId: string, expiresAt: Date): Promise<void>;
  get(sessionId: string): Promise<Date | null>;
}

// The grant belongs to one session. The expiry is stored as a timestamp and judged by the caller's clock;
// the Redis TTL only keeps the keyspace clean.
export class RedisStepUpStore implements StepUpStore {
  constructor(private readonly redis: Redis) {}

  async grant(sessionId: string, expiresAt: Date): Promise<void> {
    await this.redis.set(KEY_PREFIX + hashSessionId(sessionId), expiresAt.toISOString(), "EX", STEP_UP_TTL_SECONDS);
  }

  async get(sessionId: string): Promise<Date | null> {
    const raw = await this.redis.get(KEY_PREFIX + hashSessionId(sessionId));
    if (raw === null) return null;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
}
