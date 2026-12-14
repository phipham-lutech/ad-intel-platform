import { randomUUID } from "node:crypto";

import type { ApiKeyRecord, ApiKeyRepository, NewApiKey } from "../api-keys.types";

export interface StoredApiKey extends ApiKeyRecord {
  keyHash: string;
  createdBy: string;
}

export class MemoryApiKeyRepository implements ApiKeyRepository {
  readonly keys = new Map<string, StoredApiKey>();

  constructor(private readonly clock: () => Date = () => new Date()) {}

  list(): Promise<ApiKeyRecord[]> {
    return Promise.resolve([...this.keys.values()].reverse().map((key) => ({ ...key })));
  }

  find(id: string): Promise<ApiKeyRecord | null> {
    const key = this.keys.get(id);
    return Promise.resolve(key === undefined ? null : { ...key });
  }

  insert(key: NewApiKey): Promise<ApiKeyRecord> {
    const stored: StoredApiKey = {
      id: randomUUID(),
      name: key.name,
      prefix: key.prefix,
      keyHash: key.keyHash,
      createdBy: key.createdBy,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: this.clock(),
    };
    this.keys.set(stored.id, stored);
    return Promise.resolve({ ...stored });
  }

  revoke(id: string): Promise<ApiKeyRecord | null> {
    const key = this.keys.get(id);
    if (key === undefined) return Promise.resolve(null);
    key.revokedAt ??= this.clock();
    return Promise.resolve({ ...key });
  }
}
