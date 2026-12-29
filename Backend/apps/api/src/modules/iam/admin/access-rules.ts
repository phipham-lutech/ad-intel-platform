import { computeEffectivePermissions } from "@adintel/shared";

import { adminErrors } from "./admin.errors";

import type { PermissionOverrides, UserReach, UserRecord } from "./admin.types";
import type { AccessContext } from "../rbac/access-context";
import type { PermissionKey, RoleLevel } from "@adintel/shared";

// ADR 0018 and 0019: who may change what. Every rule here holds on top of the route's own permission and step-up.

export function effectiveOf(
  role: { level: RoleLevel; permissions: readonly string[] },
  overrides: PermissionOverrides,
): PermissionKey[] {
  return computeEffectivePermissions({
    level: role.level,
    role: role.permissions,
    grants: overrides.grant,
    revokes: overrides.revoke,
  });
}

// Which Users the actor can see at all. Null: nobody.
export function reachOf(actor: AccessContext): UserReach | null {
  if (actor.isAdmin) return {};
  return actor.level === "leader" ? { ledBy: actor.userId } : null;
}

// A permission can be granted to anyone, so creating Users, Roles and Teams also needs the level.
export function assertAdminLevel(actor: AccessContext): void {
  if (!actor.isAdmin) throw adminErrors.adminLevelRequired();
}

// A System Admin, or the Role that makes one, is out of reach for everybody else.
export function assertMayTouch(actor: AccessContext, target: { level: RoleLevel }): void {
  if (target.level === "system" && !actor.isSystemAdmin) throw adminErrors.systemAdminRequired();
}

// Only what the change adds is checked, so an admin can still narrow someone who holds more than they do.
export function assertDelegable(
  actor: AccessContext,
  before: readonly PermissionKey[],
  after: readonly PermissionKey[],
): void {
  if (actor.isSystemAdmin) return;
  const held = new Set(before);
  const missing = after.filter((key) => !held.has(key) && !actor.can(key));
  if (missing.length > 0) throw adminErrors.permissionNotDelegable(missing);
}

export function assertScopeDelegable(
  actor: AccessContext,
  target: UserRecord,
  next: { all: boolean; appIds: readonly string[] },
): void {
  if (actor.appScope.isAll || target.allApps) return;
  const held = new Set(target.appIds);
  const widens = next.all || next.appIds.some((appId) => !held.has(appId) && !actor.appScope.allows(appId));
  if (widens) throw adminErrors.appScopeNotDelegable();
}

// Nobody removes from themselves the permission they are using: the next request could not undo it.
export function assertKeeps(actor: AccessContext, permission: PermissionKey, after: readonly PermissionKey[]): void {
  if (!actor.isSystemAdmin && !after.includes(permission)) throw adminErrors.selfLockout(permission);
}
