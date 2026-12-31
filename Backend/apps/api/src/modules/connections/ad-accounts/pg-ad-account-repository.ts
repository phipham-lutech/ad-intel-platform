import type {
  AdAccountFilter,
  AdAccountListQuery,
  AdAccountRecord,
  AdAccountRepository,
  AdAccountSummary,
} from "./ad-account.repository";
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
  platform_status: AdAccountRecord["platformStatus"];
  platform_status_reason: string | null;
  status_checked_at: Date | null;
}

const RETURNING =
  "id, platform_code, external_id, name, currency, timezone, is_tracked, credential_id, last_seen_spend_at," +
  " platform_status, platform_status_reason, status_checked_at";
const COLUMNS = RETURNING.split(", ")
  .map((column) => `a.${column}`)
  .join(", ");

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
    platformStatus: row.platform_status,
    platformStatusReason: row.platform_status_reason,
    statusCheckedAt: row.status_checked_at,
  };
}

const FILTER_SQL = `($1::text IS NULL OR a.platform_code = $1)
  AND ($2::boolean IS NULL OR a.is_tracked = $2)
  AND ($3::text IS NULL
    OR a.name ILIKE $3
    OR a.external_id ILIKE $3
    OR replace(a.external_id, '-', '') ILIKE $4
    OR c.meta ->> 'label' ILIKE $3)`;

function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

function filterParams(filter: AdAccountFilter): [string | null, boolean | null, string | null, string | null] {
  const search = filter.search;
  const compact = search?.replace(/[-\s]/g, "") ?? "";
  return [
    filter.platform ?? null,
    filter.isTracked ?? null,
    search === undefined ? null : likePattern(search),
    // Google shows customer ids as 123-456-7890; typing them with or without dashes should both find the account.
    search === undefined ? null : likePattern(compact === "" ? search : compact),
  ];
}

export class PgAdAccountRepository implements AdAccountRepository {
  constructor(private readonly pool: Pool) {}

  async list(query: AdAccountListQuery): Promise<AdAccountRecord[]> {
    const result = await this.pool.query<AdAccountRow>(
      `SELECT ${COLUMNS} FROM ad_accounts a LEFT JOIN credentials c ON c.id = a.credential_id
       WHERE ${FILTER_SQL}
       ORDER BY a.is_tracked DESC, array_position(ARRAY['active', 'unknown', 'inactive'], a.platform_status),
         (a.last_seen_spend_at IS NULL), a.last_seen_spend_at DESC, a.platform_code, a.name, a.id
       OFFSET $5 LIMIT $6`,
      [...filterParams(query), query.offset, query.limit],
    );
    return result.rows.map(toRecord);
  }

  async count(filter: AdAccountFilter): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM ad_accounts a LEFT JOIN credentials c ON c.id = a.credential_id
       WHERE ${FILTER_SQL}`,
      filterParams(filter),
    );
    return Number(result.rows[0]?.total ?? 0);
  }

  async summary(): Promise<AdAccountSummary> {
    const result = await this.pool.query<AdAccountSummary>(
      `SELECT count(*)::int AS total,
         count(*) FILTER (WHERE platform_status = 'active')::int AS active,
         count(*) FILTER (WHERE platform_status = 'inactive')::int AS inactive,
         count(*) FILTER (WHERE platform_status = 'unknown')::int AS unknown,
         count(*) FILTER (WHERE is_tracked)::int AS tracked
       FROM ad_accounts`,
    );
    return result.rows[0] ?? { total: 0, active: 0, inactive: 0, unknown: 0, tracked: 0 };
  }

  async setTrackedMany(filter: AdAccountFilter, isTracked: boolean): Promise<number> {
    const result = await this.pool.query(
      `UPDATE ad_accounts SET is_tracked = $5
       WHERE is_tracked <> $5 AND (NOT $5 OR platform_status <> 'inactive') AND id IN (
         SELECT a.id FROM ad_accounts a LEFT JOIN credentials c ON c.id = a.credential_id WHERE ${FILTER_SQL}
       )`,
      [...filterParams(filter), isTracked],
    );
    return result.rowCount ?? 0;
  }

  async setTracked(id: string, isTracked: boolean): Promise<AdAccountRecord | null> {
    const result = await this.pool.query<AdAccountRow>(
      `UPDATE ad_accounts SET is_tracked = $2 WHERE id = $1 RETURNING ${RETURNING}`,
      [id, isTracked],
    );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }
}
