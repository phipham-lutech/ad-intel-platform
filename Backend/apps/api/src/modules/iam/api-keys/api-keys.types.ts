export const API_KEY_REPOSITORY = Symbol("API_KEY_REPOSITORY");

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface NewApiKey {
  name: string;
  prefix: string;
  keyHash: string;
  createdBy: string;
}

export interface ApiKeyRepository {
  list(): Promise<ApiKeyRecord[]>;
  find(id: string): Promise<ApiKeyRecord | null>;
  // Cost Export keys read every App: contract v1 has no per-App key scope.
  insert(key: NewApiKey): Promise<ApiKeyRecord>;
  // Marks an active key revoked. Returns null when no such key exists; an already revoked key is returned unchanged.
  revoke(id: string): Promise<ApiKeyRecord | null>;
}
