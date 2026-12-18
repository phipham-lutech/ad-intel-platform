import type {
  AiPurposeSettingChange,
  AiPurposeSettingRecord,
  AiPurposeSettingsRepository,
} from "../ai-models/ai-purpose-settings.repository";
import type { LlmPurpose } from "@adintel/llm-gateway";

export class MemoryAiPurposeSettingsRepository implements AiPurposeSettingsRepository {
  readonly rows = new Map<LlmPurpose, AiPurposeSettingRecord & { updatedBy: string }>();

  list(): Promise<AiPurposeSettingRecord[]> {
    return Promise.resolve([...this.rows.values()].sort((a, b) => a.purpose.localeCompare(b.purpose)));
  }

  apply(changes: readonly AiPurposeSettingChange[], actorId: string, now: Date): Promise<void> {
    for (const change of changes) {
      if (change.route === null) this.rows.delete(change.purpose);
      else
        this.rows.set(change.purpose, { purpose: change.purpose, ...change.route, updatedAt: now, updatedBy: actorId });
    }
    return Promise.resolve();
  }
}
