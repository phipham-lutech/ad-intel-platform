import { isPermissionKey, ROLE_LEVELS } from "@adintel/shared";
import { Logger } from "@nestjs/common";
import { z } from "zod";

import type { AccessSnapshot } from "./access-context";
import type { AccessCache } from "./access.cache";
import type { Redis } from "ioredis";

export const ACCESS_CACHE_TTL_SECONDS = 15 * 60;

const GLOBAL_EPOCH_KEY = "adintel:access:v3:epoch";
const userEpochKey = (userId: string): string => `adintel:access:v3:epoch:${userId}`;
const entryKey = (userId: string): string => `adintel:access:v3:entry:${userId}`;

const entrySchema = z.object({
  tag: z.string(),
  snapshot: z.object({
    level: z.enum(ROLE_LEVELS),
    permissions: z.array(z.string()),
    allApps: z.boolean(),
    appIds: z.array(z.string()),
  }),
});

type CacheRedis = Pick<Redis, "mget" | "set" | "incr">;

// An entry stores the epochs it was loaded under, and is served only while both epochs are unchanged. Invalidating
// is one INCR, so a load that overlaps an invalidation can never leave a stale entry that later callers would trust.
// If Redis fails on a read or write the caller gets the value from the database: the cache can slow a request down
// but it can never be the reason a permission is wrong. An invalidation that fails is thrown, so the writer knows.
export class RedisAccessCache implements AccessCache {
  private readonly logger = new Logger(RedisAccessCache.name);

  constructor(
    private readonly redis: CacheRedis,
    private readonly ttlSeconds: number = ACCESS_CACHE_TTL_SECONDS,
  ) {}

  async load(userId: string, loader: () => Promise<AccessSnapshot | null>): Promise<AccessSnapshot | null> {
    let tag: string;
    try {
      const [globalEpoch, userEpoch, raw] = await this.redis.mget(
        GLOBAL_EPOCH_KEY,
        userEpochKey(userId),
        entryKey(userId),
      );
      tag = `${globalEpoch ?? "0"}.${userEpoch ?? "0"}`;
      const hit = parseEntry(raw);
      if (hit?.tag === tag) return hit.snapshot;
    } catch (error) {
      this.logger.warn(`access cache read failed, using the database: ${describe(error)}`);
      return loader();
    }

    const snapshot = await loader();
    if (snapshot === null) return null;
    try {
      await this.redis.set(entryKey(userId), JSON.stringify({ tag, snapshot }), "EX", this.ttlSeconds);
    } catch (error) {
      this.logger.warn(`access cache write failed: ${describe(error)}`);
    }
    return snapshot;
  }

  async invalidateUser(userId: string): Promise<void> {
    await this.redis.incr(userEpochKey(userId));
  }

  async invalidateAll(): Promise<void> {
    await this.redis.incr(GLOBAL_EPOCH_KEY);
  }
}

function parseEntry(raw: string | null | undefined): { tag: string; snapshot: AccessSnapshot } | undefined {
  if (raw === null || raw === undefined) return undefined;
  try {
    const parsed = entrySchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return undefined;
    const { level, permissions, allApps, appIds } = parsed.data.snapshot;
    return {
      tag: parsed.data.tag,
      snapshot: { level, permissions: permissions.filter(isPermissionKey), allApps, appIds },
    };
  } catch {
    return undefined;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
