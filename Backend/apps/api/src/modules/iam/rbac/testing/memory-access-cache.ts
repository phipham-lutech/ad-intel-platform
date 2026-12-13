import type { AccessSnapshot } from "../access-context";
import type { AccessCache } from "../access.cache";

interface Entry {
  tag: string;
  snapshot: AccessSnapshot;
}

function copy(snapshot: AccessSnapshot): AccessSnapshot {
  return { permissions: [...snapshot.permissions], allApps: snapshot.allApps, appIds: [...snapshot.appIds] };
}

// Same invalidation semantics as RedisAccessCache: an entry is valid only for the epochs it was loaded under.
export class MemoryAccessCache implements AccessCache {
  private readonly entries = new Map<string, Entry>();
  private readonly userEpochs = new Map<string, number>();
  private globalEpoch = 0;

  async load(userId: string, loader: () => Promise<AccessSnapshot | null>): Promise<AccessSnapshot | null> {
    const tag = `${String(this.globalEpoch)}.${String(this.userEpochs.get(userId) ?? 0)}`;
    const hit = this.entries.get(userId);
    if (hit?.tag === tag) return copy(hit.snapshot);
    const snapshot = await loader();
    if (snapshot === null) return null;
    this.entries.set(userId, { tag, snapshot: copy(snapshot) });
    return snapshot;
  }

  invalidateUser(userId: string): Promise<void> {
    this.userEpochs.set(userId, (this.userEpochs.get(userId) ?? 0) + 1);
    return Promise.resolve();
  }

  invalidateAll(): Promise<void> {
    this.globalEpoch += 1;
    return Promise.resolve();
  }
}
