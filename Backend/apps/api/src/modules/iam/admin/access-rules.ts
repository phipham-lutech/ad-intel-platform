import { computeEffectivePermissions } from "@adintel/shared";

import { adminErrors } from "./admin.errors";

import type { PermissionOverrides, UserRecord } from "./admin.types";
import type { AccessContext } from "../rbac/access-context";
import type { PermissionKey } from "@adintel/shared";

// ADR 0018: who may change what. Every rule here holds on top of the route's own permission and step-up.

export function effectiveOf(rolePermissions: readonly string[], overrides: PermissionOverrides): PermissionKey[] {
  return computeEffectivePermissions({ role: rolePermissions, grants: overrides.grant, revokes: overrides.revoke });
}

export function assertMayTouch(actor: AccessContext, target: UserRecord): void {
  if (target.superAdmin && !actor.isSuperAdmin) throw adminErrors.superAdminRequired();
}

// Only what the change adds is checked, so an admin can still narrow someone who holds more than they do.
export function assertDelegable(
  actor: AccessContext,
  before: readonly PermissionKey[],
  after: readonly PermissionKey[],
): void {
  if (actor.isSuperAdmin) return;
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
  if (!actor.isSuperAdmin && !after.includes(permission)) throw adminErrors.selfLockout(permission);
}
