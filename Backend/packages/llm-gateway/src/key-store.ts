// Nối kho key (bảng llm_keys, llm_key_attempts) vào gateway: giao diện đọc/ghi khoá và bản cài đặt SQL.
// Trạng thái khoá và bộ đếm hạn mức luôn đọc từ DB, không giữ trong bộ nhớ tiến trình (API và workers chạy riêng).
import { z } from "zod";

import { parseCustomHeaders } from "./adapters/anthropic";
import { QUOTA_DAY_ZONE, startOfDayInZone } from "./key-pool";
import { LLM_PROVIDERS } from "./types";

import type { AnthropicConnection } from "./gateway";
import type { PoolKey, PoolKeyStatus } from "./key-pool";
import type { SqlExecutor } from "./sql-store";
import type { LlmProvider, LlmPurpose } from "./types";

// Khoá trong kho kèm nhãn, để log và màn quản trị.
export interface PoolKeyRecord extends PoolKey {
  readonly label: string;
}

// Bí mật đã giải mã của một khoá, chỉ sống trong bộ nhớ trong một lượt gọi.
export type KeyCredentials =
  | { readonly provider: "gemini" | "openai"; readonly apiKey: string }
  | { readonly provider: "gemini_gateway"; readonly apiKey: string; readonly baseUrl: string }
  | { readonly provider: "anthropic"; readonly connection: AnthropicConnection };

// Kết quả đã áp lên khoá sau lỗi; `status = null` giữ nguyên trạng thái.
export interface KeyFailureWrite {
  readonly status: "cooling" | "error" | null;
  readonly cooldownUntil: Date | null;
  readonly errorCode: string | null;
}

export interface BeginAttempt {
  readonly keyId: string;
  readonly provider: LlmProvider;
  readonly model: string;
  readonly purpose: LlmPurpose;
  readonly attemptNo: number;
  // Ước lượng token đưa vào bộ đếm TPM cho đến khi có số thực tế.
  readonly estTokens: number;
  readonly createdAt: Date;
}

export interface FinishAttempt {
  readonly outcome: "ok" | "quota_minute" | "quota_day" | "invalid_key" | "transient" | "error";
  readonly tokens: number;
  readonly latencyMs: number;
  readonly runId: string | null;
}

export interface LlmKeyStore {
  // Khoá không bị tắt của các provider cho trước, kèm bộ đếm tính đến `now`.
  loadKeys(providers: readonly LlmProvider[], now: Date): Promise<readonly PoolKeyRecord[]>;
  // Provider có ít nhất một khoá không bị tắt.
  pooledProviders(): Promise<readonly LlmProvider[]>;
  // Giải mã bí mật của khoá; ném LlmKeySecretError nếu không đọc được.
  credentialsOf(keyId: string): Promise<KeyCredentials>;
  beginAttempt(attempt: BeginAttempt): Promise<string>;
  finishAttempt(attemptId: string, finish: FinishAttempt): Promise<void>;
  applyFailure(keyId: string, write: KeyFailureWrite): Promise<void>;
  // Khoá đang nghỉ mà gọi thành công: đưa về active.
  markOk(keyId: string): Promise<void>;
}

export class LlmKeySecretError extends Error {
  constructor() {
    super("Không đọc được bí mật của khoá AI.");
    this.name = "LlmKeySecretError";
  }
}

const apiKeySecretSchema = z.object({ api_key: z.string().min(1) });
// Gemini gateway: the base URL is stored with its key, like the Claude gateway's base_url.
const geminiGatewaySecretSchema = z.object({ base_url: z.url(), api_key: z.string().min(1) });
const anthropicSecretSchema = z.object({
  base_url: z.url(),
  auth_token: z.string().min(1),
  custom_headers: z.string().optional(),
});

// Cấu hình Claude từ payload đã giải mã; null nếu sai định dạng.
export function anthropicConnectionOf(secret: unknown): AnthropicConnection | null {
  const parsed = anthropicSecretSchema.safeParse(secret);
  if (!parsed.success) return null;
  try {
    return {
      baseUrl: parsed.data.base_url.replace(/\/+$/, ""),
      authToken: parsed.data.auth_token,
      customHeaders: parseCustomHeaders(parsed.data.custom_headers),
    };
  } catch {
    return null;
  }
}

const LOAD_KEYS_SQL = `
SELECT k.id, k.provider, k.label, k.status, k.cooldown_until,
       k.rpm_limit, k.tpm_limit, k.rpd_limit,
       (SELECT count(*) FROM llm_key_attempts a
         WHERE a.llm_key_id = k.id AND a.created_at >= $1)::int AS minute_requests,
       (SELECT COALESCE(sum(a.tokens), 0) FROM llm_key_attempts a
         WHERE a.llm_key_id = k.id AND a.created_at >= $1)::int AS minute_tokens,
       (SELECT count(*) FROM llm_key_attempts a WHERE a.llm_key_id = k.id AND a.created_at >= $2)::int AS used_today,
       (SELECT max(a.created_at) FROM llm_key_attempts a WHERE a.llm_key_id = k.id) AS last_used_at
  FROM llm_keys k
 WHERE k.status <> 'inactive' AND k.provider = ANY($3::text[])`;

const POOLED_PROVIDERS_SQL = `SELECT DISTINCT provider FROM llm_keys WHERE status <> 'inactive'`;

const SECRET_SQL = `SELECT provider, secret_enc FROM llm_keys WHERE id = $1 AND status <> 'inactive'`;

const BEGIN_ATTEMPT_SQL = `
INSERT INTO llm_key_attempts
  (id, llm_key_id, provider, model, purpose, outcome, tokens, latency_ms, attempt_no, run_id, created_at)
VALUES (gen_random_uuid(), $1, $2, $3, $4, 'pending', $5, 0, $6, NULL, $7)
RETURNING id`;

const FINISH_ATTEMPT_SQL = `
UPDATE llm_key_attempts SET outcome = $2, tokens = $3, latency_ms = $4, run_id = $5 WHERE id = $1`;

// Không ghi đè khoá admin đã tắt. Khoá đã `error` chỉ nhận lỗi `error` khác: một lượt gọi chạy từ trước rồi mới timeout
// hoặc 429 không được xoá lý do khoá bị từ chối, cũng không được đưa khoá về `cooling`. Chỉ đổi status khi có
// giá trị; cooldown chỉ có khi cooling (khớp CHECK của bảng).
const APPLY_FAILURE_SQL = `
UPDATE llm_keys SET
       status = COALESCE($2::text, status),
       cooldown_until = CASE WHEN $2::text IS NULL THEN cooldown_until
                             WHEN $2::text = 'cooling' THEN $3::timestamptz
                             ELSE NULL END,
       last_error_code = COALESCE($4::text, last_error_code),
       updated_at = now()
 WHERE id = $1 AND status <> 'inactive' AND (status <> 'error' OR $2::text = 'error')`;

const MARK_OK_SQL = `
UPDATE llm_keys SET status = 'active', cooldown_until = NULL, last_error_code = NULL, updated_at = now()
 WHERE id = $1 AND status = 'cooling'`;

const MINUTE_MS = 60_000;

// Bản cài đặt SQL. `decrypt` là hàm giải mã của cipher dùng chung với `credentials`.
export class SqlLlmKeyStore implements LlmKeyStore {
  constructor(
    private readonly executor: SqlExecutor,
    private readonly decrypt: (stored: string) => string,
  ) {}

  async loadKeys(providers: readonly LlmProvider[], now: Date): Promise<readonly PoolKeyRecord[]> {
    const minuteSince = new Date(now.getTime() - MINUTE_MS);
    const out: PoolKeyRecord[] = [];
    // RPD tính theo ngày của từng provider (QUOTA_DAY_ZONE), nên truy vấn theo từng provider.
    for (const provider of providers) {
      const daySince = startOfDayInZone(now, QUOTA_DAY_ZONE[provider]);
      const result = await this.executor.query(LOAD_KEYS_SQL, [minuteSince, daySince, [provider]]);
      for (const row of result.rows) out.push(...toKeyRecord(row));
    }
    return out;
  }

  async pooledProviders(): Promise<readonly LlmProvider[]> {
    const result = await this.executor.query(POOLED_PROVIDERS_SQL, []);
    return result.rows.flatMap((row) => {
      const { provider } = row;
      return LLM_PROVIDERS.includes(provider as LlmProvider) ? [provider as LlmProvider] : [];
    });
  }

  async credentialsOf(keyId: string): Promise<KeyCredentials> {
    const result = await this.executor.query(SECRET_SQL, [keyId]);
    const row = result.rows[0];
    if (row === undefined || typeof row.secret_enc !== "string") throw new LlmKeySecretError();
    let secret: unknown;
    try {
      secret = JSON.parse(this.decrypt(row.secret_enc)) as unknown;
    } catch {
      throw new LlmKeySecretError();
    }
    if (row.provider === "anthropic") {
      const connection = anthropicConnectionOf(secret);
      if (connection === null) throw new LlmKeySecretError();
      return { provider: "anthropic", connection };
    }
    if (row.provider === "gemini_gateway") {
      const gateway = geminiGatewaySecretSchema.safeParse(secret);
      if (!gateway.success) throw new LlmKeySecretError();
      return { provider: "gemini_gateway", apiKey: gateway.data.api_key, baseUrl: gateway.data.base_url };
    }
    const parsed = apiKeySecretSchema.safeParse(secret);
    const provider = row.provider;
    if (!parsed.success || (provider !== "gemini" && provider !== "openai")) throw new LlmKeySecretError();
    return { provider, apiKey: parsed.data.api_key };
  }

  async beginAttempt(attempt: BeginAttempt): Promise<string> {
    const result = await this.executor.query(BEGIN_ATTEMPT_SQL, [
      attempt.keyId,
      attempt.provider,
      attempt.model,
      attempt.purpose,
      attempt.estTokens,
      attempt.attemptNo,
      attempt.createdAt,
    ]);
    const id = result.rows[0]?.id;
    if (typeof id !== "string") throw new Error("llm_key_attempts insert returned no id");
    return id;
  }

  async finishAttempt(attemptId: string, finish: FinishAttempt): Promise<void> {
    await this.executor.query(FINISH_ATTEMPT_SQL, [
      attemptId,
      finish.outcome,
      finish.tokens,
      finish.latencyMs,
      finish.runId,
    ]);
  }

  async applyFailure(keyId: string, write: KeyFailureWrite): Promise<void> {
    await this.executor.query(APPLY_FAILURE_SQL, [keyId, write.status, write.cooldownUntil, write.errorCode]);
  }

  async markOk(keyId: string): Promise<void> {
    await this.executor.query(MARK_OK_SQL, [keyId]);
  }
}

const KEY_STATUSES: readonly PoolKeyStatus[] = ["active", "cooling", "error"];

function toKeyRecord(row: Readonly<Record<string, unknown>>): PoolKeyRecord[] {
  const status = row.status;
  const provider = row.provider;
  if (typeof status !== "string" || !KEY_STATUSES.includes(status as PoolKeyStatus)) return [];
  if (typeof provider !== "string" || !LLM_PROVIDERS.includes(provider as LlmProvider)) return [];
  const lastUsed = row.last_used_at;
  return [
    {
      id: String(row.id),
      label: String(row.label),
      provider: provider as LlmProvider,
      status: status as PoolKeyStatus,
      cooldownUntil: row.cooldown_until instanceof Date ? row.cooldown_until : null,
      rpmLimit: Number(row.rpm_limit),
      tpmLimit: Number(row.tpm_limit),
      rpdLimit: Number(row.rpd_limit),
      minuteRequests: Number(row.minute_requests),
      minuteTokens: Number(row.minute_tokens),
      usedToday: Number(row.used_today),
      lastUsedAtMs: lastUsed instanceof Date ? lastUsed.getTime() : 0,
    },
  ];
}
