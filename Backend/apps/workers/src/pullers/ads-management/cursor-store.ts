import type { EnrichmentCursorState, EnrichmentCursorStore } from "./ports";
import type { Redis } from "ioredis";

export const ENRICHMENT_CURSOR_KEY = "enrichment:ads-management:updated-since";

const TIMESTAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/u;

export class RedisEnrichmentCursorStore implements EnrichmentCursorStore {
  constructor(
    private readonly redis: Redis,
    private readonly key: string = ENRICHMENT_CURSOR_KEY,
  ) {}

  async load(): Promise<EnrichmentCursorState> {
    const value = await this.redis.get(this.key);
    return { updatedSince: value !== null && TIMESTAMP.test(value) ? value : null };
  }

  async save(state: EnrichmentCursorState): Promise<void> {
    if (state.updatedSince === null) {
      await this.redis.del(this.key);
      return;
    }
    await this.redis.set(this.key, state.updatedSince);
  }
}

export class MemoryEnrichmentCursorStore implements EnrichmentCursorStore {
  saves = 0;

  constructor(public state: EnrichmentCursorState = { updatedSince: null }) {}

  load(): Promise<EnrichmentCursorState> {
    return Promise.resolve({ ...this.state });
  }

  save(state: EnrichmentCursorState): Promise<void> {
    this.saves += 1;
    this.state = { ...state };
    return Promise.resolve();
  }
}
