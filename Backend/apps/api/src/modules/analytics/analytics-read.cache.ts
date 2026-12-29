import { Injectable } from "@nestjs/common";

const TTL_MS = 30_000;
const MAX_ENTRIES = 200;

interface Entry {
  expiresAt: number;
  answer: Promise<unknown>;
}

// Holds the answers of data-core behind the overview and the lists for a moment, so a reload or a second person on the
// same screen does not run the same sums again. The query is the key and it carries the App Scope, so an answer is only
// ever given to a caller who may see the same Apps. A failed answer is not kept. clear() also forgets the reads still
// running, so one that began before a change is never served after it.
@Injectable()
export class AnalyticsReadCache {
  private readonly entries = new Map<string, Entry>();

  load<T>(endpoint: string, query: object, read: () => Promise<T>): Promise<T> {
    const key = `${endpoint}:${JSON.stringify(query)}`;
    const now = Date.now();
    const found = this.entries.get(key);
    // The endpoint is part of the key, so what was stored under it has the type its reader gives back.
    if (found !== undefined && found.expiresAt > now) return found.answer as Promise<T>;

    const answer = read();
    const entry: Entry = { expiresAt: now + TTL_MS, answer };
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.trim(now);
    answer.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return answer;
  }

  clear(): void {
    this.entries.clear();
  }

  // Entries sit in the order they were stored, which is also the order they expire in.
  private trim(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt > now && this.entries.size <= MAX_ENTRIES) return;
      this.entries.delete(key);
    }
  }
}
