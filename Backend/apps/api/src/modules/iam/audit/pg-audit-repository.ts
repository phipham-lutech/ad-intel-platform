import type { AuditFilter, AuditRepository, AuditRow, AuditWrite } from "./audit.types";
import type { Pool } from "pg";

const INSERT_SQL = `
  INSERT INTO audit_log
    (actor_user_id, actor_label, action, entity_type, entity_id, permission, before, after, ip, request_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)`;

const LIST_SQL = `
  SELECT a.id::text AS paging_key, a.public_id::text AS id, a.actor_user_id::text AS actor_id,
         u.email AS actor_email, a.permission, a.action, a.entity_id, a.before, a.after, a.occurred_at
  FROM audit_log a
  LEFT JOIN users u ON u.id = a.actor_user_id
  WHERE ($1::uuid IS NULL OR a.actor_user_id = $1::uuid)
    AND ($2::text IS NULL OR a.entity_type = $2::text)
    AND ($3::timestamptz IS NULL OR a.occurred_at >= $3::timestamptz)
    AND ($4::timestamptz IS NULL OR a.occurred_at <= $4::timestamptz)
    AND ($5::bigint IS NULL OR a.id < $5::bigint)
  ORDER BY a.id DESC
  LIMIT $6`;

interface ListRow {
  paging_key: string;
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  permission: string | null;
  action: string;
  entity_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  occurred_at: Date;
}

function json(value: Record<string, unknown> | null): string | null {
  return value === null ? null : JSON.stringify(value);
}

export class PgAuditRepository implements AuditRepository {
  constructor(private readonly pool: Pool) {}

  async append(entry: AuditWrite): Promise<void> {
    await this.pool.query(INSERT_SQL, [
      entry.actorUserId,
      entry.actorLabel,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.permission,
      json(entry.before),
      json(entry.after),
      entry.ip,
      entry.requestId,
    ]);
  }

  async list(filter: AuditFilter): Promise<AuditRow[]> {
    const result = await this.pool.query<ListRow>(LIST_SQL, [
      filter.actorId ?? null,
      filter.feature ?? null,
      filter.from ?? null,
      filter.to ?? null,
      filter.olderThanKey ?? null,
      filter.limit,
    ]);
    return result.rows.map((row) => ({
      pagingKey: row.paging_key,
      id: row.id,
      actorId: row.actor_id,
      actorEmail: row.actor_email,
      permission: row.permission,
      action: row.action,
      entityId: row.entity_id,
      before: row.before,
      after: row.after,
      occurredAt: row.occurred_at,
    }));
  }
}
