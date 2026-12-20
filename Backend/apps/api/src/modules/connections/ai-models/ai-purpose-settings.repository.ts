import type { LlmEffort, LlmModelRef, LlmProvider, LlmPurpose } from "@adintel/llm-gateway";

export const AI_PURPOSE_SETTINGS_REPOSITORY = Symbol("AI_PURPOSE_SETTINGS_REPOSITORY");

export interface AiPurposeSettingRecord {
  readonly purpose: LlmPurpose;
  readonly provider: LlmProvider;
  readonly model: string;
  readonly effort: LlmEffort | null;
  readonly fallback: LlmModelRef | null;
  readonly updatedAt: Date;
}

// A purpose with `route: null` goes back to the built-in routing (its row is deleted).
export interface AiPurposeSettingChange {
  readonly purpose: LlmPurpose;
  readonly route: Omit<AiPurposeSettingRecord, "purpose" | "updatedAt"> | null;
}

export interface AiBudgetRecord {
  readonly purpose: LlmPurpose;
  // numeric(12,4) as text, for example "5.0000".
  readonly dailyUsdLimit: string;
}

// A purpose with `dailyUsdLimit: null` loses its budget (its row is deleted), which stops its spending.
export interface AiBudgetChange {
  readonly purpose: LlmPurpose;
  readonly dailyUsdLimit: string | null;
}

export interface AiPurposeSettingsRepository {
  list(): Promise<AiPurposeSettingRecord[]>;
  listBudgets(): Promise<AiBudgetRecord[]>;
  // Routes and budgets are written in one transaction.
  apply(
    changes: readonly AiPurposeSettingChange[],
    actorId: string,
    now: Date,
    budgets?: readonly AiBudgetChange[],
  ): Promise<void>;
}
