import { LLM_PROVIDERS } from "@adintel/llm-gateway";

import type { KeyDayRequests, KeyRecord, KeyUsageRepository } from "./key-usage.repository";
import type { Pool } from "pg";

interface KeyRow {
  id: string;
  type: KeyRecord["type"];
  provider: string;
  label: string | null;
  status: KeyRecord["status"];
  last_error_code: string | null;
  cooldown_until: Date | null;
  counted_from: string | null;
}

// An AI key once saved in credentials has moved to llm_keys, so its old row is left out. The workers count the requests
// of platform keys since the day their first count was stored; llm_key_attempts has every call since the key exists.
const LIST_KEYS = `
SELECT k.* FROM (
  SELECT c.id, 'platform' AS type, c.platform_code AS provider, nullif(c.meta ->> 'label', '') AS label, c.status,
         c.meta ->> 'last_error_code' AS last_error_code, NULL::timestamptz AS cooldown_until,
         CASE WHEN counted.first_day IS NOT NULL
              THEN greatest(counted.first_day, (c.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) END::text
           AS counted_from
  FROM credentials c CROSS JOIN (SELECT min(day) AS first_day FROM credential_request_days) counted
  WHERE c.platform_code <> ALL ($1::text[])
  UNION ALL
  SELECT id, 'ai', provider, label, status, last_error_code, cooldown_until,
         (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text
  FROM llm_keys
) k
ORDER BY k.type DESC, k.provider, k.label NULLS LAST, k.id`;

const REQUESTS_BY_DAY = `
SELECT credential_id AS key_id, day::text AS date, requests::float8 AS requests
FROM credential_request_days
WHERE day BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR credential_id = $3)
UNION ALL
SELECT a.llm_key_id, (a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text, count(*)::float8
FROM llm_keys k JOIN llm_key_attempts a ON a.llm_key_id = k.id
WHERE a.created_at >= $1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
  AND a.created_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
  AND ($3::uuid IS NULL OR k.id = $3)
GROUP BY 1, 2
ORDER BY 1, 2`;

export class PgKeyUsageRepository implements KeyUsageRepository {
  constructor(private readonly pool: Pool) {}

  async listKeys(): Promise<KeyRecord[]> {
    const result = await this.pool.query<KeyRow>(LIST_KEYS, [LLM_PROVIDERS]);
    return result.rows.map((row) => ({
      id: row.id,
      type: row.type,
      provider: row.provider,
      label: row.label,
      status: row.status,
      lastErrorCode: row.last_error_code,
      cooldownUntil: row.cooldown_until,
      countedFrom: row.counted_from,
    }));
  }

  async requestsByDay(from: string, to: string, keyId?: string): Promise<KeyDayRequests[]> {
    const result = await this.pool.query<{ key_id: string; date: string; requests: number }>(REQUESTS_BY_DAY, [
      from,
      to,
      keyId ?? null,
    ]);
    return result.rows.map((row) => ({ keyId: row.key_id, date: row.date, requests: row.requests }));
  }
}
