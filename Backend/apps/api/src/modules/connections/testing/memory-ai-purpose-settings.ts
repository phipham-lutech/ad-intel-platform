import type {
  AiBudgetChange,
  AiBudgetRecord,
  AiPurposeSettingChange,
  AiPurposeSettingRecord,
  AiPurposeSettingsRepository,
} from "../ai-models/ai-purpose-settings.repository";
import type { LlmPurpose } from "@adintel/llm-gateway";

export class MemoryAiPurposeSettingsRepository implements AiPurposeSettingsRepository {
  readonly rows = new Map<LlmPurpose, AiPurposeSettingRecord & { updatedBy: string }>();

  readonly budgets = new Map<LlmPurpose, string>();

  list(): Promise<AiPurposeSettingRecord[]> {
    return Promise.resolve([...this.rows.values()].sort((a, b) => a.purpose.localeCompare(b.purpose)));
  }

  listBudgets(): Promise<AiBudgetRecord[]> {
    const records = [...this.budgets].map(([purpose, dailyUsdLimit]) => ({ purpose, dailyUsdLimit }));
    return Promise.resolve(records.sort((a, b) => a.purpose.localeCompare(b.purpose)));
  }

  apply(
    changes: readonly AiPurposeSettingChange[],
    actorId: string,
    now: Date,
    budgets: readonly AiBudgetChange[] = [],
  ): Promise<void> {
    for (const budget of budgets) {
      // Like numeric(12,4): a stored limit always has four decimals.
      if (budget.dailyUsdLimit === null) this.budgets.delete(budget.purpose);
      else this.budgets.set(budget.purpose, Number(budget.dailyUsdLimit).toFixed(4));
    }
    for (const change of changes) {
      if (change.route === null) this.rows.delete(change.purpose);
      else
        this.rows.set(change.purpose, { purpose: change.purpose, ...change.route, updatedAt: now, updatedBy: actorId });
    }
    return Promise.resolve();
  }
}
