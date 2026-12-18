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

export interface AiPurposeSettingsRepository {
  list(): Promise<AiPurposeSettingRecord[]>;
  apply(changes: readonly AiPurposeSettingChange[], actorId: string, now: Date): Promise<void>;
}
