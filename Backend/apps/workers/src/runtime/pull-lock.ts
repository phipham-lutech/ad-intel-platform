import { randomUUID } from "node:crypto";

import type { Redis } from "ioredis";

export interface PullLockKey {
  platform: string;
  accountId: string;
  date: string;
  kind: string;
}

export function pullLockKey(key: PullLockKey): string {
  return `lock:pull:${key.platform}:${key.accountId}:${key.date}:${key.kind}`;
}

export interface PullLockOptions {
  ttlMs?: number;
  heartbeatMs?: number;
}

export interface PullLockHandle {
  release(): Promise<void>;
}

export type LockedResult<T> = { acquired: true; value: T } | { acquired: false };

const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const EXTEND_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

const DEFAULT_TTL_MS = 120_000;

export class PullLock {
  private readonly ttlMs: number;
  private readonly heartbeatMs: number;

  constructor(
    private readonly redis: Redis,
    options: PullLockOptions = {},
  ) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.heartbeatMs = options.heartbeatMs ?? Math.floor(this.ttlMs / 3);
  }

  async acquire(key: string, owner: string = randomUUID()): Promise<PullLockHandle | null> {
    const granted = await this.redis.set(key, owner, "PX", this.ttlMs, "NX");
    if (granted === null && !(await this.takeOver(key, owner))) {
      return null;
    }
    return this.handle(key, owner);
  }

  async withLock<T>(key: string, work: () => Promise<T> | T, owner?: string): Promise<LockedResult<T>> {
    const handle = await this.acquire(key, owner);
    if (!handle) {
      return { acquired: false };
    }
    try {
      return { acquired: true, value: await work() };
    } finally {
      await handle.release();
    }
  }

  private async takeOver(key: string, owner: string): Promise<boolean> {
    const extended = await this.redis.eval(EXTEND_SCRIPT, 1, key, owner, this.ttlMs);
    return extended === 1;
  }

  private handle(key: string, owner: string): PullLockHandle {
    const timer =
      this.heartbeatMs > 0
        ? setInterval(() => {
            this.redis.eval(EXTEND_SCRIPT, 1, key, owner, this.ttlMs).catch(() => undefined);
          }, this.heartbeatMs)
        : undefined;
    timer?.unref();
    return {
      release: async () => {
        if (timer) {
          clearInterval(timer);
        }
        await this.redis.eval(RELEASE_SCRIPT, 1, key, owner);
      },
    };
  }
}
