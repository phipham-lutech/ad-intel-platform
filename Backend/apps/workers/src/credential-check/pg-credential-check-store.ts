import { SECRET_UNREADABLE, type CredentialCheckStore, type StoredCredential } from "./credential-check-job";

import type { Pool } from "pg";

const LIST_SQL = `
SELECT id, platform_code, secret_enc, meta, status, meta ->> 'last_error_code' AS error_code
  FROM credentials
 WHERE status IN ('active', 'error')
 ORDER BY platform_code, created_at, id`;

const MARK_SQL = `
UPDATE credentials
   SET status = 'error',
       meta = meta || jsonb_build_object('last_error', $3::jsonb, 'last_error_code', $4::text)
 WHERE id = $1 AND status = 'active' AND secret_enc = $2`;

const CLEAR_SQL = `
UPDATE credentials
   SET status = 'active', meta = meta - 'last_error' - 'last_error_code'
 WHERE id = $1 AND status = 'error' AND secret_enc = $2 AND meta ->> 'last_error_code' = $3`;

const ERROR_REFS = `
SELECT jsonb_build_object('platform', platform_code, 'credential_id', id, 'label', COALESCE(meta ->> 'label', ''),
                          'code', COALESCE(meta ->> 'last_error_code', 'UNKNOWN')) AS ref
  FROM credentials
 WHERE status = 'error'`;

// One row per provider whose enabled AI keys are all in error, with the reason of the key that failed last. A cooling
// key comes back by itself and an inactive one was turned off by a person, so neither is a problem to report.
const AI_KEY_ERROR_REFS = `
SELECT jsonb_build_object('provider', provider,
                          'code', COALESCE((array_agg(last_error_code ORDER BY updated_at DESC, id))[1], 'UNKNOWN')
                         ) AS ref
  FROM llm_keys
 WHERE status <> 'inactive'
 GROUP BY provider
HAVING bool_and(status = 'error')`;

const ALERT_SOURCES = [
  { kind: "credential_error", refs: ERROR_REFS },
  { kind: "ai_key_error", refs: AI_KEY_ERROR_REFS },
] as const;

const resolveAlertsSql = (refs: string): string => `
UPDATE data_health_alerts
   SET status = 'resolved', resolved_at = now()
 WHERE kind = $1 AND status = 'open' AND ref NOT IN (${refs})`;

const raiseAlertsSql = (refs: string): string => `
INSERT INTO data_health_alerts (kind, ref)
SELECT $1, broken.ref FROM (${refs}) broken
ON CONFLICT DO NOTHING`;

interface CredentialRow {
  id: string;
  platform_code: string;
  secret_enc: string;
  meta: Record<string, unknown>;
  status: "active" | "error";
  error_code: string | null;
}

export class PgCredentialCheckStore implements CredentialCheckStore {
  constructor(
    private readonly pool: Pick<Pool, "query">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(): Promise<StoredCredential[]> {
    const result = await this.pool.query<CredentialRow>(LIST_SQL);
    return result.rows.map((row) => ({
      id: row.id,
      platform: row.platform_code,
      secretEnc: row.secret_enc,
      meta: row.meta,
      status: row.status,
      errorCode: row.error_code,
    }));
  }

  async markUnreadable({ id, secretEnc }: StoredCredential): Promise<boolean> {
    const lastError = { at: this.now().toISOString(), code: SECRET_UNREADABLE };
    const result = await this.pool.query(MARK_SQL, [id, secretEnc, JSON.stringify(lastError), SECRET_UNREADABLE]);
    return (result.rowCount ?? 0) > 0;
  }

  async clearUnreadable({ id, secretEnc }: StoredCredential): Promise<boolean> {
    const result = await this.pool.query(CLEAR_SQL, [id, secretEnc, SECRET_UNREADABLE]);
    return (result.rowCount ?? 0) > 0;
  }

  async syncAlerts(): Promise<void> {
    for (const { kind, refs } of ALERT_SOURCES) {
      await this.pool.query(resolveAlertsSql(refs), [kind]);
      await this.pool.query(raiseAlertsSql(refs), [kind]);
    }
  }
}
