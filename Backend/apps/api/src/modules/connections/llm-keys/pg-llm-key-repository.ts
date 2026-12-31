import { LlmKeyLabelTakenError } from "./llm-key.repository";

import type {
  DaySince,
  LlmKeyCreate,
  LlmKeyPatch,
  LlmKeyRecord,
  LlmKeyRepository,
  LlmKeySecretWrite,
  LlmKeyStatus,
  LlmKeyTestOutcome,
} from "./llm-key.repository";
import type { LlmProvider } from "@adintel/llm-gateway";
import type { Pool } from "pg";

interface LlmKeyRow {
  id: string;
  provider: LlmProvider;
  label: string;
  key_last4: string;
  model: string;
  status: LlmKeyStatus;
  cooldown_until: Date | null;
  last_error_code: string | null;
  last_tested_at: Date | null;
  rpm_limit: number;
  tpm_limit: number;
  rpd_limit: number;
  used_today: number;
  created_at: Date;
  updated_at: Date;
}

const UNIQUE_VIOLATION = "23505";

// $1 gemini, $2 openai, $3 anthropic: the day each provider's quota resets. Pending rows count, like the gateway does.
const SELECT = `
SELECT k.id, k.provider, k.label, k.key_last4, k.model, k.status, k.cooldown_until, k.last_error_code,
       k.last_tested_at, k.rpm_limit, k.tpm_limit, k.rpd_limit, k.created_at, k.updated_at,
       (SELECT count(*) FROM llm_key_attempts a
         WHERE a.llm_key_id = k.id
           AND a.created_at >= CASE k.provider WHEN 'gemini' THEN $1::timestamptz
                                               WHEN 'openai' THEN $2::timestamptz
                                               ELSE $3::timestamptz END)::int AS used_today
  FROM llm_keys k`;

const LIST = `${SELECT} ORDER BY k.provider, k.label`;
const FIND = `${SELECT} WHERE k.id = $4`;

const INSERT = `
INSERT INTO llm_keys
  (provider, label, secret_enc, key_last4, model, rpm_limit, tpm_limit, rpd_limit, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
RETURNING id`;

// Turning a key on or off clears the cooldown (the table allows a cooldown only while cooling) and, when turning it
// on, the last error.
const UPDATE = `
UPDATE llm_keys SET
       label = COALESCE($2::text, label),
       model = COALESCE($3::text, model),
       status = COALESCE($4::text, status),
       cooldown_until = CASE WHEN $4::text IS NULL THEN cooldown_until ELSE NULL END,
       last_error_code = CASE WHEN $4::text = 'active' THEN NULL ELSE last_error_code END,
       rpm_limit = COALESCE($5::int, rpm_limit),
       tpm_limit = COALESCE($6::int, tpm_limit),
       rpd_limit = COALESCE($7::int, rpd_limit),
       updated_at = $8::timestamptz
 WHERE id = $1
RETURNING id`;

const REPLACE_SECRET = `
UPDATE llm_keys SET secret_enc = $2, key_last4 = $3, status = 'active', cooldown_until = NULL,
       last_error_code = NULL, last_tested_at = $4::timestamptz, updated_at = $4::timestamptz
 WHERE id = $1
RETURNING id`;

// A test without a verdict ($2 is null) leaves a key in error with the reason it was refused.
const RECORD_TEST = `
UPDATE llm_keys SET
       status = CASE WHEN status = 'inactive' THEN 'inactive' ELSE COALESCE($2::text, status) END,
       cooldown_until = CASE WHEN status = 'inactive' THEN cooldown_until
                             WHEN $2::text IS NULL THEN cooldown_until
                             ELSE NULL END,
       last_error_code = CASE WHEN $2::text IS NULL AND status = 'error' THEN COALESCE(last_error_code, $3::text)
                              ELSE $3::text END,
       last_tested_at = $4::timestamptz,
       updated_at = $4::timestamptz
 WHERE id = $1
RETURNING id`;

function toRecord(row: LlmKeyRow): LlmKeyRecord {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    keyLast4: row.key_last4,
    model: row.model,
    status: row.status,
    cooldownUntil: row.cooldown_until,
    lastErrorCode: row.last_error_code,
    lastTestedAt: row.last_tested_at,
    rpmLimit: row.rpm_limit,
    tpmLimit: row.tpm_limit,
    rpdLimit: row.rpd_limit,
    usedToday: row.used_today,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sinceParams(since: DaySince): [Date, Date, Date] {
  return [since.gemini, since.openai, since.anthropic];
}

export class PgLlmKeyRepository implements LlmKeyRepository {
  constructor(private readonly pool: Pool) {}

  async list(since: DaySince): Promise<LlmKeyRecord[]> {
    const result = await this.pool.query<LlmKeyRow>(LIST, sinceParams(since));
    return result.rows.map(toRecord);
  }

  async find(id: string, since: DaySince): Promise<LlmKeyRecord | null> {
    const result = await this.pool.query<LlmKeyRow>(FIND, [...sinceParams(since), id]);
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async findSecret(id: string): Promise<{ provider: LlmProvider; secretEnc: string } | null> {
    const result = await this.pool.query<{ provider: LlmProvider; secret_enc: string }>(
      "SELECT provider, secret_enc FROM llm_keys WHERE id = $1",
      [id],
    );
    const row = result.rows[0];
    return row === undefined ? null : { provider: row.provider, secretEnc: row.secret_enc };
  }

  async create(write: LlmKeyCreate, since: DaySince): Promise<LlmKeyRecord> {
    let id: string | undefined;
    try {
      const result = await this.pool.query<{ id: string }>(INSERT, [
        write.provider,
        write.label,
        write.secretEnc,
        write.keyLast4,
        write.model,
        write.rpmLimit,
        write.tpmLimit,
        write.rpdLimit,
        write.now,
      ]);
      id = result.rows[0]?.id;
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw new LlmKeyLabelTakenError();
      throw error;
    }
    if (id === undefined) throw new Error("llm_keys insert returned no id");
    const created = await this.find(id, since);
    if (created === null) throw new Error("llm_keys row vanished after insert");
    return created;
  }

  async update(id: string, patch: LlmKeyPatch, since: DaySince): Promise<LlmKeyRecord | null> {
    try {
      const result = await this.pool.query(UPDATE, [
        id,
        patch.label ?? null,
        patch.model ?? null,
        patch.status ?? null,
        patch.rpmLimit ?? null,
        patch.tpmLimit ?? null,
        patch.rpdLimit ?? null,
        patch.now,
      ]);
      if (result.rowCount === 0) return null;
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw new LlmKeyLabelTakenError();
      throw error;
    }
    return this.find(id, since);
  }

  async replaceSecret(id: string, write: LlmKeySecretWrite, since: DaySince): Promise<LlmKeyRecord | null> {
    const result = await this.pool.query(REPLACE_SECRET, [id, write.secretEnc, write.keyLast4, write.now]);
    return result.rowCount === 0 ? null : this.find(id, since);
  }

  async recordTest(id: string, outcome: LlmKeyTestOutcome, since: DaySince): Promise<LlmKeyRecord | null> {
    const result = await this.pool.query(RECORD_TEST, [id, outcome.status, outcome.errorCode, outcome.now]);
    return result.rowCount === 0 ? null : this.find(id, since);
  }

  async remove(id: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM llm_keys WHERE id = $1", [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
