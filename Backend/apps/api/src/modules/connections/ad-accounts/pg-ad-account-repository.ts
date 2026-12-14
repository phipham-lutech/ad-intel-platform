import type { AdAccountListQuery, AdAccountRecord, AdAccountRepository } from "./ad-account.repository";
import type { Pool } from "pg";

interface AdAccountRow {
  id: string;
  platform_code: string;
  external_id: string;
  name: string;
  currency: string;
  timezone: string;
  is_tracked: boolean;
  credential_id: string | null;
  last_seen_spend_at: Date | null;
}

const COLUMNS =
  "id, platform_code, external_id, name, currency, timezone, is_tracked, credential_id, last_seen_spend_at";

function toRecord(row: AdAccountRow): AdAccountRecord {
  return {
    id: row.id,
    platform: row.platform_code,
    externalId: row.external_id,
    name: row.name,
    currency: row.currency,
    timezone: row.timezone,
    isTracked: row.is_tracked,
    credentialId: row.credential_id,
    lastSeenSpendAt: row.last_seen_spend_at,
  };
}

export class PgAdAccountRepository implements AdAccountRepository {
  constructor(private readonly pool: Pool) {}

  async list(query: AdAccountListQuery): Promise<AdAccountRecord[]> {
    const result = await this.pool.query<AdAccountRow>(
      `SELECT ${COLUMNS} FROM ad_accounts
       WHERE ($1::text IS NULL OR platform_code = $1) AND ($2::boolean IS NULL OR is_tracked = $2)
       ORDER BY is_tracked, (last_seen_spend_at IS NULL), last_seen_spend_at DESC, platform_code, name, id
       OFFSET $3 LIMIT $4`,
      [query.platform ?? null, query.isTracked ?? null, query.offset, query.limit],
    );
    return result.rows.map(toRecord);
  }

  async setTracked(id: string, isTracked: boolean): Promise<AdAccountRecord | null> {
    const result = await this.pool.query<AdAccountRow>(
      `UPDATE ad_accounts SET is_tracked = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, isTracked],
    );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }
}
