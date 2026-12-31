import { LlmKeyLabelTakenError } from "../llm-keys/llm-key.repository";

import type {
  LlmKeyCreate,
  LlmKeyPatch,
  LlmKeyRecord,
  LlmKeyRepository,
  LlmKeySecretWrite,
  LlmKeyTestOutcome,
} from "../llm-keys/llm-key.repository";
import type { LlmProvider } from "@adintel/llm-gateway";

interface Row extends Omit<LlmKeyRecord, "usedToday"> {
  readonly secretEnc: string;
}

export class MemoryLlmKeyRepository implements LlmKeyRepository {
  readonly rows = new Map<string, Row>();
  // Calls today per key id; tests set it to see used_today.
  readonly usedToday = new Map<string, number>();
  private sequence = 0;

  private record(row: Row): LlmKeyRecord {
    return {
      id: row.id,
      provider: row.provider,
      label: row.label,
      keyLast4: row.keyLast4,
      model: row.model,
      status: row.status,
      cooldownUntil: row.cooldownUntil,
      lastErrorCode: row.lastErrorCode,
      lastTestedAt: row.lastTestedAt,
      rpmLimit: row.rpmLimit,
      tpmLimit: row.tpmLimit,
      rpdLimit: row.rpdLimit,
      usedToday: this.usedToday.get(row.id) ?? 0,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  list(): Promise<LlmKeyRecord[]> {
    const rows = [...this.rows.values()].sort(
      (a, b) => a.provider.localeCompare(b.provider) || a.label.localeCompare(b.label),
    );
    return Promise.resolve(rows.map((row) => this.record(row)));
  }

  find(id: string): Promise<LlmKeyRecord | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? null : this.record(row));
  }

  findSecret(id: string): Promise<{ provider: LlmProvider; secretEnc: string } | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? null : { provider: row.provider, secretEnc: row.secretEnc });
  }

  create(write: LlmKeyCreate): Promise<LlmKeyRecord> {
    this.assertLabelFree(write.provider, write.label, null);
    this.sequence += 1;
    const id = `00000000-0000-4000-8000-${String(this.sequence).padStart(12, "0")}`;
    const row: Row = {
      id,
      provider: write.provider,
      label: write.label,
      keyLast4: write.keyLast4,
      model: write.model,
      status: "active",
      cooldownUntil: null,
      lastErrorCode: null,
      lastTestedAt: null,
      rpmLimit: write.rpmLimit,
      tpmLimit: write.tpmLimit,
      rpdLimit: write.rpdLimit,
      createdAt: write.now,
      updatedAt: write.now,
      secretEnc: write.secretEnc,
    };
    this.rows.set(id, row);
    return Promise.resolve(this.record(row));
  }

  update(id: string, patch: LlmKeyPatch): Promise<LlmKeyRecord | null> {
    const row = this.rows.get(id);
    if (row === undefined) return Promise.resolve(null);
    if (patch.label !== undefined) this.assertLabelFree(row.provider, patch.label, id);
    const status = patch.status ?? row.status;
    const next: Row = {
      ...row,
      label: patch.label ?? row.label,
      model: patch.model ?? row.model,
      status,
      cooldownUntil: patch.status === undefined ? row.cooldownUntil : null,
      lastErrorCode: patch.status === "active" ? null : row.lastErrorCode,
      rpmLimit: patch.rpmLimit ?? row.rpmLimit,
      tpmLimit: patch.tpmLimit ?? row.tpmLimit,
      rpdLimit: patch.rpdLimit ?? row.rpdLimit,
      updatedAt: patch.now,
    };
    this.rows.set(id, next);
    return Promise.resolve(this.record(next));
  }

  replaceSecret(id: string, write: LlmKeySecretWrite): Promise<LlmKeyRecord | null> {
    const row = this.rows.get(id);
    if (row === undefined) return Promise.resolve(null);
    const next: Row = {
      ...row,
      secretEnc: write.secretEnc,
      keyLast4: write.keyLast4,
      status: "active",
      cooldownUntil: null,
      lastErrorCode: null,
      lastTestedAt: write.now,
      updatedAt: write.now,
    };
    this.rows.set(id, next);
    return Promise.resolve(this.record(next));
  }

  recordTest(id: string, outcome: LlmKeyTestOutcome): Promise<LlmKeyRecord | null> {
    const row = this.rows.get(id);
    if (row === undefined) return Promise.resolve(null);
    const off = row.status === "inactive";
    const status = off || outcome.status === null ? row.status : outcome.status;
    const next: Row = {
      ...row,
      status,
      cooldownUntil: off || outcome.status === null ? row.cooldownUntil : null,
      lastErrorCode:
        outcome.status === null && row.status === "error"
          ? (row.lastErrorCode ?? outcome.errorCode)
          : outcome.errorCode,
      lastTestedAt: outcome.now,
      updatedAt: outcome.now,
    };
    this.rows.set(id, next);
    return Promise.resolve(this.record(next));
  }

  remove(id: string): Promise<boolean> {
    return Promise.resolve(this.rows.delete(id));
  }

  private assertLabelFree(provider: LlmProvider, label: string, exceptId: string | null): void {
    for (const row of this.rows.values()) {
      if (row.provider === provider && row.label === label && row.id !== exceptId) throw new LlmKeyLabelTakenError();
    }
  }
}
