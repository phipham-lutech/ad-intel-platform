import type {
  AiBudgetChange,
  AiBudgetRecord,
  AiPurposeSettingChange,
  AiPurposeSettingRecord,
  AiPurposeSettingsRepository,
} from "./ai-purpose-settings.repository";
import type { LlmEffort, LlmProvider, LlmPurpose } from "@adintel/llm-gateway";
import type { Pool } from "pg";

interface Row {
  purpose: LlmPurpose;
  provider: LlmProvider;
  model: string;
  effort: LlmEffort | null;
  fallback_provider: LlmProvider | null;
  fallback_model: string | null;
  updated_at: Date;
}

const UPSERT = `
  INSERT INTO ai_purpose_settings
    (purpose, provider, model, effort, fallback_provider, fallback_model, updated_by, updated_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  ON CONFLICT (purpose) DO UPDATE
  SET provider = EXCLUDED.provider, model = EXCLUDED.model, effort = EXCLUDED.effort,
      fallback_provider = EXCLUDED.fallback_provider, fallback_model = EXCLUDED.fallback_model,
      updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;

const UPSERT_BUDGET = `
  INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ($1, $2)
  ON CONFLICT (purpose) DO UPDATE SET daily_usd_limit = EXCLUDED.daily_usd_limit`;

function toRecord(row: Row): AiPurposeSettingRecord {
  return {
    purpose: row.purpose,
    provider: row.provider,
    model: row.model,
    effort: row.effort,
    fallback:
      row.fallback_provider === null || row.fallback_model === null
        ? null
        : { provider: row.fallback_provider, model: row.fallback_model },
    updatedAt: row.updated_at,
  };
}

export class PgAiPurposeSettingsRepository implements AiPurposeSettingsRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<AiPurposeSettingRecord[]> {
    const result = await this.pool.query<Row>(
      `SELECT purpose, provider, model, effort, fallback_provider, fallback_model, updated_at
       FROM ai_purpose_settings ORDER BY purpose`,
    );
    return result.rows.map(toRecord);
  }

  async listBudgets(): Promise<AiBudgetRecord[]> {
    const result = await this.pool.query<{ purpose: LlmPurpose; daily_usd_limit: string }>(
      "SELECT purpose, daily_usd_limit::text AS daily_usd_limit FROM ai_budgets ORDER BY purpose",
    );
    return result.rows.map((row) => ({ purpose: row.purpose, dailyUsdLimit: row.daily_usd_limit }));
  }

  async apply(
    changes: readonly AiPurposeSettingChange[],
    actorId: string,
    now: Date,
    budgets: readonly AiBudgetChange[] = [],
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const change of changes) {
        const { route } = change;
        if (route === null) {
          await client.query("DELETE FROM ai_purpose_settings WHERE purpose = $1", [change.purpose]);
          continue;
        }
        await client.query(UPSERT, [
          change.purpose,
          route.provider,
          route.model,
          route.effort,
          route.fallback?.provider ?? null,
          route.fallback?.model ?? null,
          actorId,
          now,
        ]);
      }
      for (const budget of budgets) {
        if (budget.dailyUsdLimit === null) {
          await client.query("DELETE FROM ai_budgets WHERE purpose = $1", [budget.purpose]);
          continue;
        }
        await client.query(UPSERT_BUDGET, [budget.purpose, budget.dailyUsdLimit]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
