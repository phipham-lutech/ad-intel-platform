export const AUDIT_REPOSITORY = Symbol("AUDIT_REPOSITORY");

export interface AuditWrite {
  actorUserId: string | null;
  actorLabel: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  permission: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string | null;
  requestId: string | null;
}

export interface AuditRow {
  pagingKey: string;
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  permission: string | null;
  action: string;
  entityId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  occurredAt: Date;
}

export interface AuditFilter {
  actorId?: string;
  feature?: string;
  from?: Date;
  to?: Date;
  olderThanKey?: string;
  limit: number;
}

export interface AuditRepository {
  append(entry: AuditWrite): Promise<void>;
  list(filter: AuditFilter): Promise<AuditRow[]>;
}
