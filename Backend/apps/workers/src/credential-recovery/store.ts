import type { Pool } from "pg";

export type ProbedPlatform = "meta" | "google" | "tiktok" | "adjust";

export interface FailedCredential {
  id: string;
  platform: ProbedPlatform;
  secretEnc: string;
  meta: Record<string, unknown>;
  errorCode: string | null;
}

export interface RecoveryStore {
  failed(): Promise<FailedCredential[]>;
  // False when an admin replaced, enabled or disabled the credential while it was being probed.
  reactivate(credential: Pick<FailedCredential, "id" | "secretEnc">): Promise<boolean>;
}

const PLATFORMS: readonly ProbedPlatform[] = ["meta", "google", "tiktok", "adjust"];

// Errors a probe cannot disprove. SECRET_UNREADABLE is about our encryption key, not the platform. ADJUST_FORBIDDEN is
// a refused report, while the probe only lists apps: it would pass, and the next pull would mark the credential again.
const NOT_PROBED: readonly string[] = ["SECRET_UNREADABLE", "ADJUST_FORBIDDEN"];

const FAILED_SQL = `
SELECT id::text AS id, platform_code, secret_enc, meta, meta->>'last_error_code' AS error_code
FROM credentials
WHERE status = 'error' AND platform_code = ANY($1::text[])
  AND coalesce(meta->>'last_error_code', '') <> ALL($2::text[])
ORDER BY created_at`;

const REACTIVATE_SQL = `
UPDATE credentials
SET status = 'active', meta = meta - 'last_error_code' - 'last_error'
WHERE id = $1::uuid AND status = 'error' AND secret_enc = $2`;

export class PgRecoveryStore implements RecoveryStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async failed(): Promise<FailedCredential[]> {
    const { rows } = await this.pool.query<{
      id: string;
      platform_code: ProbedPlatform;
      secret_enc: string;
      meta: Record<string, unknown>;
      error_code: string | null;
    }>(FAILED_SQL, [PLATFORMS, NOT_PROBED]);
    return rows.map((row) => ({
      id: row.id,
      platform: row.platform_code,
      secretEnc: row.secret_enc,
      meta: row.meta,
      errorCode: row.error_code,
    }));
  }

  async reactivate({ id, secretEnc }: Pick<FailedCredential, "id" | "secretEnc">): Promise<boolean> {
    const { rowCount } = await this.pool.query(REACTIVATE_SQL, [id, secretEnc]);
    return rowCount === 1;
  }
}
