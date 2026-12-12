import { randomUUID } from "node:crypto";

import { Redis } from "ioredis";

export const redisUrl = process.env.REDIS_URL;

function requireRedis(name: string, define: () => void): void {
  describe(name, () => {
    it("needs REDIS_URL, which CI always provides", () => {
      throw new Error("REDIS_URL is not set; Redis integration specs cannot run");
    });
    define();
  });
}

export const describeRedis: (name: string, define: () => void) => void = redisUrl
  ? describe
  : process.env.CI
    ? requireRedis
    : describe.skip;

export function connectTestRedis(): Redis {
  if (!redisUrl) {
    throw new Error("REDIS_URL is required for Redis integration specs");
  }
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

export function uniqueName(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  probe: () => Promise<T | undefined> | T | undefined,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error("waitFor timed out");
    }
    await sleep(options.intervalMs ?? 25);
  }
}
