import { hashSessionId, newSessionId, SESSION_IDLE_TTL_SECONDS } from "../session/session-store";

import type { SessionRecord, SessionStore } from "../session/session-store";

interface Entry {
  record: SessionRecord;
  expiresAt: number;
}

export class MemorySessionStore implements SessionStore {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly idleTtlSeconds: number = SESSION_IDLE_TTL_SECONDS,
  ) {}

  create(record: SessionRecord): Promise<string> {
    const sessionId = newSessionId();
    this.entries.set(hashSessionId(sessionId), { record, expiresAt: this.now() + this.idleTtlSeconds * 1000 });
    return Promise.resolve(sessionId);
  }

  get(sessionId: string): Promise<SessionRecord | null> {
    const key = hashSessionId(sessionId);
    const entry = this.entries.get(key);
    if (!entry) return Promise.resolve(null);
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return Promise.resolve(null);
    }
    entry.expiresAt = this.now() + this.idleTtlSeconds * 1000;
    return Promise.resolve(entry.record);
  }

  destroy(sessionId: string): Promise<void> {
    this.entries.delete(hashSessionId(sessionId));
    return Promise.resolve();
  }

  destroyAllForUser(userId: string, exceptSessionId?: string): Promise<void> {
    const keep = exceptSessionId === undefined ? undefined : hashSessionId(exceptSessionId);
    for (const [key, entry] of this.entries) {
      if (entry.record.userId === userId && key !== keep) this.entries.delete(key);
    }
    return Promise.resolve();
  }

  size(): number {
    return this.entries.size;
  }
}
