import { randomUUID } from "node:crypto";

import type { AuditFilter, AuditRepository, AuditRow, AuditWrite } from "../audit.types";

interface StoredAudit extends AuditWrite {
  key: number;
  publicId: string;
  occurredAt: Date;
}

export class MemoryAuditRepository implements AuditRepository {
  readonly entries: StoredAudit[] = [];
  failWrites = false;
  private counter = 0;

  constructor(
    private readonly now: () => Date,
    private readonly emailOf: (userId: string) => string | null,
  ) {}

  append(entry: AuditWrite): Promise<void> {
    if (this.failWrites) return Promise.reject(new Error("audit store down"));
    this.counter += 1;
    this.entries.push({ ...entry, key: this.counter, publicId: randomUUID(), occurredAt: this.now() });
    return Promise.resolve();
  }

  list(filter: AuditFilter): Promise<AuditRow[]> {
    const olderThan = filter.olderThanKey === undefined ? undefined : Number(filter.olderThanKey);
    const rows = this.entries
      .filter((entry) => filter.actorId === undefined || entry.actorUserId === filter.actorId)
      .filter((entry) => filter.feature === undefined || entry.entityType === filter.feature)
      .filter((entry) => filter.from === undefined || entry.occurredAt >= filter.from)
      .filter((entry) => filter.to === undefined || entry.occurredAt <= filter.to)
      .filter((entry) => olderThan === undefined || entry.key < olderThan)
      .sort((left, right) => right.key - left.key)
      .slice(0, filter.limit)
      .map((entry): AuditRow => ({
        pagingKey: String(entry.key),
        id: entry.publicId,
        actorId: entry.actorUserId,
        actorEmail: entry.actorUserId === null ? null : this.emailOf(entry.actorUserId),
        permission: entry.permission,
        action: entry.action,
        entityId: entry.entityId,
        before: entry.before,
        after: entry.after,
        occurredAt: entry.occurredAt,
      }));
    return Promise.resolve(rows);
  }
}
