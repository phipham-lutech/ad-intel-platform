import type { LlmProvider, LlmPurpose } from "./types";

export type VerifierResult = "passed" | "rejected" | "not_applicable";

export interface AiRunRecord {
  readonly purpose: LlmPurpose;
  readonly provider: LlmProvider;
  readonly model: string;
  readonly promptVersion: string;
  readonly evidencePackHash: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: string;
  readonly latencyMs: number;
  // Thứ tự lần thử trong một lệnh generate (1 = provider chính, 2 = fallback).
  readonly attempts: number;
}

export interface AiRunStore {
  record(run: AiRunRecord): Promise<string>;
  spentUsdSince(purpose: LlmPurpose, since: Date): Promise<string>;
  markVerifierResult(runId: string, result: VerifierResult): Promise<void>;
}

export interface AiBudgetStore {
  dailyLimitUsd(purpose: LlmPurpose): Promise<string | null>;
}
