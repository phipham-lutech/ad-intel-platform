import type { AdjustTokenSignal } from "./ports";
import type { Redis } from "ioredis";

// Written by the api when an admin sets an Adjust app token (api: ADJUST_TOKENS_PENDING_KEY).
export const ADJUST_TOKENS_PENDING_KEY = "adjust:tokens-pending";

const TAKE_LIMIT = 1000;

// SPOP removes what it returns, so two workers never serve the same App.
export class RedisAdjustTokenSignal implements AdjustTokenSignal {
  constructor(private readonly redis: Redis) {}

  async take(): Promise<string[]> {
    return this.redis.spop(ADJUST_TOKENS_PENDING_KEY, TAKE_LIMIT);
  }
}
