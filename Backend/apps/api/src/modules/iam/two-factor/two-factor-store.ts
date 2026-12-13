import type { Redis } from "ioredis";

export const TWO_FACTOR_STORE = Symbol("TWO_FACTOR_STORE");

export const MAX_FACTOR_ATTEMPTS = 5;
export const FACTOR_WINDOW_SECONDS = 15 * 60;

const STEP_PREFIX = "adintel:totp-used:";
const ATTEMPT_PREFIX = "adintel:factor-attempts:";
const STEP_TTL_SECONDS = 120;

export type AttemptReservation = { allowed: true } | { allowed: false; retryAt: Date };

// Short-lived state of the second factor, kept apart from the password lockout so that probing with a correct
// password (which resets that lockout) cannot be used to keep guessing codes.
export interface TwoFactorStore {
  // A time step is claimed once per user, so a code seen on the wire cannot be replayed inside its validity window.
  claimStep(userId: string, step: number): Promise<boolean>;
  // Counts the attempt before it is checked, so parallel guesses cannot exceed the limit.
  reserveAttempt(userId: string, now: Date): Promise<AttemptReservation>;
  clearAttempts(userId: string): Promise<void>;
}

export class RedisTwoFactorStore implements TwoFactorStore {
  constructor(private readonly redis: Redis) {}

  async claimStep(userId: string, step: number): Promise<boolean> {
    const result = await this.redis.set(`${STEP_PREFIX}${userId}:${String(step)}`, "1", "EX", STEP_TTL_SECONDS, "NX");
    return result === "OK";
  }

  async reserveAttempt(userId: string, now: Date): Promise<AttemptReservation> {
    const key = ATTEMPT_PREFIX + userId;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, FACTOR_WINDOW_SECONDS);
    if (count <= MAX_FACTOR_ATTEMPTS) return { allowed: true };
    const remainingMs = await this.redis.pttl(key);
    return {
      allowed: false,
      retryAt: new Date(now.getTime() + (remainingMs > 0 ? remainingMs : FACTOR_WINDOW_SECONDS * 1000)),
    };
  }

  async clearAttempts(userId: string): Promise<void> {
    await this.redis.del(ATTEMPT_PREFIX + userId);
  }
}
