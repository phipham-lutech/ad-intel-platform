import type { AiBudgetStore, AiRunRecord, AiRunStore, VerifierResult } from "./ledger";
import type { LlmPurpose } from "./types";

export interface SqlExecutor {
  query(text: string, params: readonly unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

function firstString(rows: readonly Record<string, unknown>[], column: string): string | null {
  const value = rows[0]?.[column];
  return typeof value === "string" ? value : null;
}

// Lưu ai_runs / đọc ai_budgets trên Postgres. `executor` là pg.Pool hoặc bất kỳ đối tượng có `query(text, values)`.
export class SqlLlmStore implements AiRunStore, AiBudgetStore {
  constructor(private readonly executor: SqlExecutor) {}

  async record(run: AiRunRecord): Promise<string> {
    const result = await this.executor.query(
      `INSERT INTO ai_runs (purpose, provider, model, prompt_version, evidence_pack_hash, input_tokens, output_tokens,
         cost_usd, latency_ms, attempts)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id::text AS id`,
      [
        run.purpose,
        run.provider,
        run.model,
        run.promptVersion,
        run.evidencePackHash,
        run.inputTokens,
        run.outputTokens,
        run.costUsd,
        run.latencyMs,
        run.attempts,
      ],
    );
    const id = firstString(result.rows, "id");
    if (id === null) throw new Error("INSERT ai_runs không trả id");
    return id;
  }

  async spentUsdSince(purpose: LlmPurpose, since: Date): Promise<string> {
    const result = await this.executor.query(
      "SELECT COALESCE(SUM(cost_usd), 0)::text AS spent FROM ai_runs WHERE purpose = $1 AND created_at >= $2",
      [purpose, since.toISOString()],
    );
    return firstString(result.rows, "spent") ?? "0";
  }

  async markVerifierResult(runId: string, result: VerifierResult): Promise<void> {
    await this.executor.query("UPDATE ai_runs SET verifier_result = $2 WHERE id = $1", [runId, result]);
  }

  async dailyLimitUsd(purpose: LlmPurpose): Promise<string | null> {
    const result = await this.executor.query(
      "SELECT daily_usd_limit::text AS daily_limit FROM ai_budgets WHERE purpose = $1",
      [purpose],
    );
    return firstString(result.rows, "daily_limit");
  }
}
