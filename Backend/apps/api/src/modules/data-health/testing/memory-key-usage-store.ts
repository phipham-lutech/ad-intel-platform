import { randomUUID } from "node:crypto";

import type { KeyDayRequests, KeyRecord, KeyUsageRepository } from "../key-usage/key-usage.repository";

export class MemoryKeyUsageStore {
  readonly keys: KeyRecord[] = [];
  readonly requests: KeyDayRequests[] = [];

  addKey(overrides: Partial<KeyRecord> = {}): KeyRecord {
    const key: KeyRecord = {
      id: randomUUID(),
      type: "platform",
      provider: "meta",
      label: "Meta system user",
      status: "active",
      lastErrorCode: null,
      cooldownUntil: null,
      countedFrom: "2026-01-01",
      ...overrides,
    };
    this.keys.push(key);
    return key;
  }

  readonly repository: KeyUsageRepository = {
    listKeys: () => Promise.resolve([...this.keys]),
    requestsByDay: (from, to, keyId) =>
      Promise.resolve(
        this.requests.filter(
          (row) => row.date >= from && row.date <= to && (keyId === undefined || row.keyId === keyId),
        ),
      ),
  };
}
