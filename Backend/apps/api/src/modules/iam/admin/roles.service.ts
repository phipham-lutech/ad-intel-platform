import { Inject, Injectable } from "@nestjs/common";

import { catalogOrder, keepsUserManagement, toRoleBody } from "./admin.bodies";
import { adminErrors } from "./admin.errors";
import { idParamSchema, parseWith, roleCodeFromName, roleInputSchema } from "./admin.schemas";
import { ADMIN_REPOSITORY } from "./admin.types";
import { AccessService } from "../rbac/access.service";

import type { RoleBody } from "./admin.bodies";
import type { AdminRepository, RoleRecord } from "./admin.types";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";

const PERMISSION = "users.manage";

function auditShape(role: RoleRecord): Record<string, unknown> {
  return { name: role.name, require_2fa: role.require2fa, permissions: catalogOrder(role.permissions) };
}

@Injectable()
export class RolesService {
  constructor(
    @Inject(ADMIN_REPOSITORY) private readonly repository: AdminRepository,
    private readonly access: AccessService,
  ) {}

  async list(): Promise<ItemList<RoleBody>> {
    return { items: (await this.repository.listRoles()).map(toRoleBody) };
  }

  async create(rawBody: unknown, audit: AuditRecorder): Promise<RoleBody> {
    const body = parseWith(roleInputSchema, rawBody, "body");
    const created = await this.repository.createRole({
      code: roleCodeFromName(body.name),
      name: body.name,
      require2fa: body.require_2fa,
      permissions: body.permissions,
    });
    if (created === "conflict") throw adminErrors.roleNameTaken();
    audit({ permission: PERMISSION, entityId: created.id, before: null, after: auditShape(created) });
    return toRoleBody(created);
  }

  async update(rawId: string, rawBody: unknown, actorId: string, audit: AuditRecorder): Promise<RoleBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(roleInputSchema, rawBody, "body");
    const before = await this.repository.findRole(id);
    if (before === null) throw adminErrors.roleNotFound();

    const actor = await this.repository.findUser(actorId);
    if (actor?.roleId === id) {
      const overrides = await this.repository.loadOverrides(actorId);
      if (!keepsUserManagement(body.permissions, overrides)) throw adminErrors.selfLockout();
    }

    const updated = await this.repository.updateRole(id, {
      name: body.name,
      require2fa: body.require_2fa,
      permissions: body.permissions,
    });
    if (updated === null) throw adminErrors.roleNotFound();
    if (updated === "conflict") throw adminErrors.roleNameTaken();
    await this.access.invalidateAllUsers();
    audit({ permission: PERMISSION, entityId: id, before: auditShape(before), after: auditShape(updated) });
    return toRoleBody(updated);
  }
}
