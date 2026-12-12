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
  readonly signal: AbortSignal;
  release(): Promise<void>;
}

export interface LockHolder {
  owner: string;
  remainingMs: number;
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

export class PullLockLostError extends Error {
  constructor(readonly key: string) {
    super(`pull lock ${key} was lost while the work was running`);
    this.name = "PullLockLostError";
  }
}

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
    return granted === null ? null : this.handle(key, owner);
  }

  async holder(key: string): Promise<LockHolder | null> {
    const [owner, remainingMs] = await Promise.all([this.redis.get(key), this.redis.pttl(key)]);
    return owner === null ? null : { owner, remainingMs: Math.max(0, remainingMs) };
  }

  async withLock<T>(
    key: string,
    work: (signal: AbortSignal) => Promise<T> | T,
    owner?: string,
  ): Promise<LockedResult<T>> {
    const handle = await this.acquire(key, owner);
    if (!handle) {
      return { acquired: false };
    }
    try {
      return { acquired: true, value: await work(handle.signal) };
    } finally {
      await handle.release();
    }
  }

  private handle(key: string, owner: string): PullLockHandle {
    const lost = new AbortController();
    const extend = async (): Promise<void> => {
      const extended = await this.redis.eval(EXTEND_SCRIPT, 1, key, owner, this.ttlMs);
      if (extended !== 1) {
        clearInterval(timer);
        lost.abort(new PullLockLostError(key));
      }
    };
    const timer =
      this.heartbeatMs > 0
        ? setInterval(() => {
            extend().catch(() => undefined);
          }, this.heartbeatMs)
        : undefined;
    timer?.unref();
    return {
      signal: lost.signal,
      release: async () => {
        if (timer) {
          clearInterval(timer);
        }
        await this.redis.eval(RELEASE_SCRIPT, 1, key, owner);
      },
    };
  }
}
