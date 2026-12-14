import type { ApiKeyRecord, ApiKeyRepository, NewApiKey } from "./api-keys.types";
import type { Pool, QueryResultRow } from "pg";

const COLUMNS = "id::text AS id, name, key_prefix, last_used_at, revoked_at, created_at";

interface ApiKeyRow extends QueryResultRow {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

function toRecord(row: ApiKeyRow): ApiKeyRecord {
  return {
    id: row.id,
    name: row.name,
    prefix: row.key_prefix,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export class PgApiKeyRepository implements ApiKeyRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<ApiKeyRecord[]> {
    const result = await this.pool.query<ApiKeyRow>(`SELECT ${COLUMNS} FROM api_keys ORDER BY created_at DESC, id`);
    return result.rows.map(toRecord);
  }

  async find(id: string): Promise<ApiKeyRecord | null> {
    const result = await this.pool.query<ApiKeyRow>(`SELECT ${COLUMNS} FROM api_keys WHERE id = $1::uuid`, [id]);
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async insert(key: NewApiKey): Promise<ApiKeyRecord> {
    const result = await this.pool.query<ApiKeyRow>(
      `INSERT INTO api_keys (name, key_prefix, key_hash, all_apps, created_by)
       VALUES ($1, $2, $3, true, $4::uuid) RETURNING ${COLUMNS}`,
      [key.name, key.prefix, key.keyHash, key.createdBy],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("api key insert returned no row");
    return toRecord(row);
  }

  async revoke(id: string): Promise<ApiKeyRecord | null> {
    await this.pool.query(
      "UPDATE api_keys SET status = 'revoked', revoked_at = now() WHERE id = $1::uuid AND status = 'active'",
      [id],
    );
    return this.find(id);
  }
}
