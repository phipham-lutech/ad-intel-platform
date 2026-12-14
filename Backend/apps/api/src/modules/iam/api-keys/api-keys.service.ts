import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { generateApiKey } from "./api-key.secret";
import { apiKeyErrors } from "./api-keys.errors";
import { API_KEY_REPOSITORY } from "./api-keys.types";
import { parseWith } from "../admin/admin.schemas";

import type { ApiKeyRecord, ApiKeyRepository } from "./api-keys.types";
import type { ApiKey, ApiKeyCreated } from "../../../openapi/contract/access.contract";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";

export type ApiKeyBody = { [K in keyof ApiKey]: ApiKey[K] };
export type ApiKeyCreatedBody = { [K in keyof ApiKeyCreated]: ApiKeyCreated[K] };

const PERMISSION = "export_keys.manage";
const SCOPES: ApiKey["scopes"] = ["export_cost"];

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  scopes: z
    .array(z.literal("export_cost"))
    .min(1)
    .transform(() => [...SCOPES]),
});

function toBody(key: ApiKeyRecord): ApiKeyBody {
  return {
    id: key.id,
    name: key.name,
    prefix: key.prefix,
    scopes: [...SCOPES],
    last_used_at: key.lastUsedAt === null ? null : key.lastUsedAt.toISOString(),
    revoked_at: key.revokedAt === null ? null : key.revokedAt.toISOString(),
    created_at: key.createdAt.toISOString(),
  };
}

function auditShape(key: ApiKeyRecord): Record<string, unknown> {
  return { name: key.name, prefix: key.prefix, scopes: [...SCOPES], revoked_at: key.revokedAt?.toISOString() ?? null };
}

@Injectable()
export class ApiKeysService {
  constructor(@Inject(API_KEY_REPOSITORY) private readonly repository: ApiKeyRepository) {}

  async list(): Promise<ItemList<ApiKeyBody>> {
    return { items: (await this.repository.list()).map(toBody) };
  }

  // The plain key leaves this method only in the returned body. The audit entry and the database get the prefix and
  // the hash.
  async create(rawBody: unknown, actorId: string, audit: AuditRecorder): Promise<ApiKeyCreatedBody> {
    const body = parseWith(createSchema, rawBody, "body");
    const generated = generateApiKey();
    const created = await this.repository.insert({
      name: body.name,
      prefix: generated.prefix,
      keyHash: generated.hash,
      createdBy: actorId,
    });
    audit({ permission: PERMISSION, entityId: created.id, before: null, after: auditShape(created) });
    return { ...toBody(created), secret: generated.plain };
  }

  async revoke(rawId: string, audit: AuditRecorder): Promise<void> {
    const id = parseWith(z.uuid(), rawId, "id");
    const before = await this.repository.find(id);
    if (before === null) throw apiKeyErrors.notFound();
    const beforeShape = auditShape(before);
    const revoked = await this.repository.revoke(id);
    if (revoked === null) throw apiKeyErrors.notFound();
    audit({ permission: PERMISSION, entityId: id, before: beforeShape, after: auditShape(revoked) });
  }
}
