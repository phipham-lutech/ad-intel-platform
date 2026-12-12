import { formatMicroUsd, parseMicroUsd } from "./decimal";

import type { AiBudgetStore, AiRunRecord, AiRunStore, VerifierResult } from "./ledger";
import type { LlmPurpose } from "./types";

export interface StoredAiRun extends AiRunRecord {
  readonly id: string;
  readonly createdAt: Date;
  readonly verifierResult: VerifierResult;
}

// Bản trong bộ nhớ của ai_runs/ai_budgets cho test và chạy cục bộ không có Postgres.
export class InMemoryLlmLedger implements AiRunStore, AiBudgetStore {
  readonly runs: StoredAiRun[] = [];
  private readonly limits = new Map<LlmPurpose, string>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  setDailyLimit(purpose: LlmPurpose, usd: string): void {
    this.limits.set(purpose, usd);
  }

  record(run: AiRunRecord): Promise<string> {
    const id = `run-${String(this.runs.length + 1)}`;
    this.runs.push({ ...run, id, createdAt: this.now(), verifierResult: "not_applicable" });
    return Promise.resolve(id);
  }

  spentUsdSince(purpose: LlmPurpose, since: Date): Promise<string> {
    let total = 0n;
    for (const run of this.runs) {
      if (run.purpose === purpose && run.createdAt >= since) total += parseMicroUsd(run.costUsd) ?? 0n;
    }
    return Promise.resolve(formatMicroUsd(total));
  }

  markVerifierResult(runId: string, result: VerifierResult): Promise<void> {
    const index = this.runs.findIndex((run) => run.id === runId);
    const found = this.runs[index];
    if (found !== undefined) this.runs[index] = { ...found, verifierResult: result };
    return Promise.resolve();
  }

  dailyLimitUsd(purpose: LlmPurpose): Promise<string | null> {
    return Promise.resolve(this.limits.get(purpose) ?? null);
  }
}
