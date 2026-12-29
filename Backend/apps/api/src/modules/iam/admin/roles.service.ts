import { Inject, Injectable } from "@nestjs/common";

import { assertAdminLevel, assertDelegable, assertKeeps, assertMayTouch, effectiveOf } from "./access-rules";
import { toRoleBody } from "./admin.bodies";
import { adminErrors } from "./admin.errors";
import { idParamSchema, parseWith, roleCodeFromName, roleInputSchema } from "./admin.schemas";
import { ADMIN_REPOSITORY } from "./admin.types";
import { authErrors } from "../auth/auth.errors";
import { AccessService } from "../rbac/access.service";

import type { RoleBody } from "./admin.bodies";
import type { AdminRepository, RoleRecord } from "./admin.types";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";
import type { PermissionKey, RoleLevel } from "@adintel/shared";

const NO_OVERRIDES = { grant: [], revoke: [] };

const permissionsOf = (role: RoleRecord): PermissionKey[] => effectiveOf(role, NO_OVERRIDES);

function auditShape(role: RoleRecord): Record<string, unknown> {
  return { name: role.name, level: role.level, require_2fa: role.require2fa, permissions: permissionsOf(role) };
}

interface RoleChange {
  name: string;
  level: RoleLevel;
  permissions: PermissionKey[];
}

// Rules rest on the level of a default Role, so it is fixed. System Admin is fixed whole, apart from forcing 2FA.
function assertSystemRoleKept(before: RoleRecord, next: RoleChange): void {
  if (!before.isSystem) return;
  const renamed = next.name !== before.name || next.permissions.length !== permissionsOf(before).length;
  if (next.level !== before.level || (before.level === "system" && renamed)) throw adminErrors.roleIsSystem();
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
    assertAdminLevel(actor);
    if (body.level === "system") throw authErrors.validation("level");
    assertDelegable(actor, [], body.permissions);
    const created = await this.repository.createRole({
      code: roleCodeFromName(body.name),
      name: body.name,
      level: body.level,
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
    assertAdminLevel(actor);
    const before = await this.repository.findRole(id);
    if (before === null) throw adminErrors.roleNotFound();
    assertMayTouch(actor, before);
    assertSystemRoleKept(before, body);
    if (body.level === "system" && before.level !== "system") throw authErrors.validation("level");

    assertDelegable(actor, permissionsOf(before), body.permissions);
    const self = await this.repository.findUser(actor.userId);
    if (self?.roleId === id) {
      const overrides = await this.repository.loadOverrides(actor.userId);
      assertKeeps(actor, "roles.update", effectiveOf(body, overrides));
    }

    const updated = await this.repository.updateRole(id, {
      name: body.name,
      level: body.level,
      require2fa: body.require_2fa,
      permissions: body.level === "system" ? [] : body.permissions,
    });
    if (updated === null) throw adminErrors.roleNotFound();
    if (updated === "conflict") throw adminErrors.roleNameTaken();
    if ("inUseBy" in updated) throw adminErrors.roleInUse(updated.inUseBy);
    await this.access.invalidateAllUsers();
    audit({ permission: "roles.update", entityId: id, before: auditShape(before), after: auditShape(updated) });
    return toRoleBody(updated);
  }

  async remove(rawId: string, actor: AccessContext, audit: AuditRecorder): Promise<void> {
    const id = parseWith(idParamSchema, rawId, "id");
    assertAdminLevel(actor);
    const role = await this.repository.findRole(id);
    if (role === null) throw adminErrors.roleNotFound();
    if (role.isSystem) throw adminErrors.roleIsSystem();

    const outcome = await this.repository.deleteRole(id);
    if (outcome === null) throw adminErrors.roleNotFound();
    if (outcome !== "deleted") throw adminErrors.roleInUse(outcome.inUseBy);
    audit({ permission: "roles.delete", entityId: id, before: auditShape(role), after: null });
  }
}
