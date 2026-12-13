import type { TwoFactorRepository, TwoFactorState, TwoFactorStatus } from "./two-factor.repository";
import type { Pool } from "pg";

interface StateRow {
  enabled: boolean;
  required: boolean;
  totp_secret_enc: string | null;
  recovery_codes_hash: unknown;
}

const REQUIRED_EXPRESSION = `(
  r.require_2fa
  OR COALESCE((SELECT (value)::text = 'true' FROM security_settings WHERE key = 'require_2fa_all'), false)
)`;

const STATE_SQL = `
SELECT u.totp_enabled_at IS NOT NULL AS enabled, ${REQUIRED_EXPRESSION} AS required,
  u.totp_secret_enc, u.recovery_codes_hash
FROM users u JOIN roles r ON r.id = u.role_id
WHERE u.id = $1 AND u.status = 'active'`;

const STATUS_SQL = `
SELECT u.totp_enabled_at IS NOT NULL AS enabled, ${REQUIRED_EXPRESSION} AS required
FROM users u JOIN roles r ON r.id = u.role_id
WHERE u.id = $1 AND u.status = 'active'`;

const SAVE_PENDING_SQL = `
UPDATE users SET totp_secret_enc = $2, recovery_codes_hash = NULL, updated_at = $3
WHERE id = $1 AND status = 'active' AND totp_enabled_at IS NULL
RETURNING id`;

const ENABLE_SQL = `
UPDATE users SET totp_enabled_at = $4, recovery_codes_hash = $3::jsonb, updated_at = $4
WHERE id = $1 AND status = 'active' AND totp_enabled_at IS NULL AND totp_secret_enc = $2
RETURNING id`;

const DISABLE_SQL = `
UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, recovery_codes_hash = NULL, updated_at = $2
WHERE id = $1 AND totp_enabled_at IS NOT NULL
RETURNING id`;

// Concurrent requests re-check the WHERE clause on the latest row version, so a code is consumed at most once.
const CONSUME_SQL = `
UPDATE users SET recovery_codes_hash = (
  SELECT COALESCE(jsonb_agg(element), '[]'::jsonb)
  FROM jsonb_array_elements(users.recovery_codes_hash) AS element
  WHERE element <> to_jsonb($2::text)
)
WHERE id = $1 AND status = 'active' AND totp_enabled_at IS NOT NULL
  AND jsonb_typeof(recovery_codes_hash) = 'array' AND recovery_codes_hash @> to_jsonb($2::text)
RETURNING id`;

function hashesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export class PgTwoFactorRepository implements TwoFactorRepository {
  constructor(private readonly pool: Pool) {}

  async getStatus(userId: string): Promise<TwoFactorStatus | null> {
    const result = await this.pool.query<TwoFactorStatus>(STATUS_SQL, [userId]);
    return result.rows[0] ?? null;
  }

  async getState(userId: string): Promise<TwoFactorState | null> {
    const result = await this.pool.query<StateRow>(STATE_SQL, [userId]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      enabled: row.enabled,
      required: row.required,
      secretEnc: row.totp_secret_enc,
      recoveryHashes: hashesOf(row.recovery_codes_hash),
    };
  }

  async savePendingSecret(userId: string, secretEnc: string, now: Date): Promise<boolean> {
    const result = await this.pool.query(SAVE_PENDING_SQL, [userId, secretEnc, now]);
    return result.rowCount === 1;
  }

  async enable(userId: string, secretEnc: string, recoveryHashes: string[], now: Date): Promise<boolean> {
    const result = await this.pool.query(ENABLE_SQL, [userId, secretEnc, JSON.stringify(recoveryHashes), now]);
    return result.rowCount === 1;
  }

  async disable(userId: string, now: Date): Promise<boolean> {
    const result = await this.pool.query(DISABLE_SQL, [userId, now]);
    return result.rowCount === 1;
  }

  async consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
    const result = await this.pool.query(CONSUME_SQL, [userId, codeHash]);
    return result.rowCount === 1;
  }
}
