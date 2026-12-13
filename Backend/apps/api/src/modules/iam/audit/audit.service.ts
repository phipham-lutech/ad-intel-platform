import { Inject, Injectable } from "@nestjs/common";

import { auditQuerySchema, decodeCursor, encodeCursor } from "./audit.schemas";
import { AUDIT_REPOSITORY } from "./audit.types";
import { parseBody } from "../auth/auth.schemas";

import type { AuditFilter, AuditRepository, AuditRow } from "./audit.types";
import type { AuditEntry } from "../../../openapi/contract/access.contract";
import type { CursorPage } from "../../../openapi/contract/common.dto";

export type AuditEntryBody = { [K in keyof AuditEntry]: AuditEntry[K] };
export type AuditPageBody = CursorPage<AuditEntryBody>;

function toEntry(row: AuditRow): AuditEntryBody {
  return {
    id: row.id,
    actor_id: row.actorId,
    actor_email: row.actorEmail,
    permission: row.permission ?? "",
    action: row.action,
    target_id: row.entityId,
    before: row.before,
    after: row.after,
    created_at: row.occurredAt.toISOString(),
  };
}

@Injectable()
export class AuditService {
  constructor(@Inject(AUDIT_REPOSITORY) private readonly repository: AuditRepository) {}

  async list(rawQuery: unknown): Promise<AuditPageBody> {
    const query = parseBody(auditQuerySchema, rawQuery ?? {});
    const filter: AuditFilter = { limit: query.limit + 1 };
    if (query.actor_id !== undefined) filter.actorId = query.actor_id;
    if (query.feature !== undefined) filter.feature = query.feature;
    if (query.from !== undefined) filter.from = new Date(query.from);
    if (query.to !== undefined) filter.to = new Date(query.to);
    if (query.cursor !== undefined) filter.olderThanKey = decodeCursor(query.cursor);

    const rows = await this.repository.list(filter);
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const next = rows.length > query.limit && last !== undefined ? encodeCursor(last.pagingKey) : null;
    return { items: page.map(toEntry), next_cursor: next };
  }
}
