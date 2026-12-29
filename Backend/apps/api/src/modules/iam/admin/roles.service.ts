import { Inject, Injectable } from "@nestjs/common";

import { assertDelegable, assertKeeps, effectiveOf } from "./access-rules";
import { toRoleBody } from "./admin.bodies";
import { adminErrors } from "./admin.errors";
import { idParamSchema, parseWith, roleCodeFromName, roleInputSchema } from "./admin.schemas";
import { ADMIN_REPOSITORY } from "./admin.types";
import { AccessService } from "../rbac/access.service";

import type { RoleBody } from "./admin.bodies";
import type { AdminRepository, RoleRecord } from "./admin.types";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";
import type { PermissionKey } from "@adintel/shared";

const NO_OVERRIDES = { grant: [], revoke: [] };

const permissionsOf = (role: RoleRecord): PermissionKey[] => effectiveOf(role.permissions, NO_OVERRIDES);

function auditShape(role: RoleRecord): Record<string, unknown> {
  return { name: role.name, require_2fa: role.require2fa, permissions: permissionsOf(role) };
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

  async create(rawBody: unknown, actor: AccessContext, audit: AuditRecorder): Promise<RoleBody> {
    const body = parseWith(roleInputSchema, rawBody, "body");
    assertDelegable(actor, [], body.permissions);
    const created = await this.repository.createRole({
      code: roleCodeFromName(body.name),
      name: body.name,
      require2fa: body.require_2fa,
      permissions: body.permissions,
    });
    if (created === "conflict") throw adminErrors.roleNameTaken();
    audit({ permission: "roles.create", entityId: created.id, before: null, after: auditShape(created) });
    return toRoleBody(created);
  }

  async update(rawId: string, rawBody: unknown, actor: AccessContext, audit: AuditRecorder): Promise<RoleBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(roleInputSchema, rawBody, "body");
    const before = await this.repository.findRole(id);
    if (before === null) throw adminErrors.roleNotFound();

    assertDelegable(actor, permissionsOf(before), body.permissions);
    const self = await this.repository.findUser(actor.userId);
    if (self?.roleId === id) {
      const overrides = await this.repository.loadOverrides(actor.userId);
      assertKeeps(actor, "roles.update", effectiveOf(body.permissions, overrides));
    }

    const updated = await this.repository.updateRole(id, {
      name: body.name,
      require2fa: body.require_2fa,
      permissions: body.permissions,
    });
    if (updated === null) throw adminErrors.roleNotFound();
    if (updated === "conflict") throw adminErrors.roleNameTaken();
    await this.access.invalidateAllUsers();
    audit({ permission: "roles.update", entityId: id, before: auditShape(before), after: auditShape(updated) });
    return toRoleBody(updated);
  }

  async remove(rawId: string, audit: AuditRecorder): Promise<void> {
    const id = parseWith(idParamSchema, rawId, "id");
    const role = await this.repository.findRole(id);
    if (role === null) throw adminErrors.roleNotFound();
    if (role.isSystem) throw adminErrors.roleIsSystem();

    const outcome = await this.repository.deleteRole(id);
    if (outcome === null) throw adminErrors.roleNotFound();
    if (outcome !== "deleted") throw adminErrors.roleInUse(outcome.inUseBy);
    audit({ permission: "roles.delete", entityId: id, before: auditShape(role), after: null });
  }
}
