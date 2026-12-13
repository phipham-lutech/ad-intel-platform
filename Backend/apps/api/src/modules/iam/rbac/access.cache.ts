import type { AccessSnapshot } from "./access-context";

export const ACCESS_CACHE = Symbol("ACCESS_CACHE");

export interface AccessCache {
  // Returns the cached snapshot, or calls loader and caches what it returns. A null result is never cached. A snapshot
  // whose load overlapped an invalidation is not served to later callers.
  load(userId: string, loader: () => Promise<AccessSnapshot | null>): Promise<AccessSnapshot | null>;
  invalidateUser(userId: string): Promise<void>;
  invalidateAll(): Promise<void>;
}
