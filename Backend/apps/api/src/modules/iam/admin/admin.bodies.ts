import { computeEffectivePermissions } from "@adintel/shared";

import type { PermissionOverrides, RoleRecord, SecuritySettingsRecord, UserRecord } from "./admin.types";
import type {
  PermissionOverrides as OverridesBody,
  Role,
  SecuritySettings,
  User,
  UserAppScope,
  UserOverrides,
} from "../../../openapi/contract/access.contract";
import type { AppScope } from "../../../openapi/contract/auth.contract";

type Body<T> = { [K in keyof T]: T[K] };

export type UserBody = Omit<Body<User>, "app_scope"> & { app_scope: Body<AppScope> };
export type RoleBody = Body<Role>;
export type UserOverridesBody = Body<UserOverrides>;
export type UserAppScopeBody = Body<UserAppScope>;
export type SecuritySettingsBody = Body<SecuritySettings>;
export type OverridesPayload = Body<OverridesBody>;

export const MANAGE_USERS = "users.manage";

export function toUserBody(user: UserRecord, now: Date): UserBody {
  const locked = user.status === "active" && user.lockedUntil !== null && user.lockedUntil > now;
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    status: locked ? "locked" : user.status,
    role_ids: [user.roleId],
    two_factor_enabled: user.twoFactorEnabled,
    app_scope: { all: user.allApps, app_ids: [...user.appIds] },
    last_login_at: user.lastLoginAt === null ? null : user.lastLoginAt.toISOString(),
  };
}

// Role permissions in catalog order; a key that left the catalog is not shown.
export function catalogOrder(keys: readonly string[]): string[] {
  return computeEffectivePermissions({ role: keys, grants: [], revokes: [] });
}

export function toRoleBody(role: RoleRecord): RoleBody {
  return {
    id: role.id,
    name: role.name,
    require_2fa: role.require2fa,
    permissions: catalogOrder(role.permissions),
    user_count: role.userCount,
  };
}

export function toOverridesBody(
  userId: string,
  rolePermissions: readonly string[],
  overrides: PermissionOverrides,
): UserOverridesBody {
  return {
    user_id: userId,
    grant: catalogOrder(overrides.grant),
    revoke: catalogOrder(overrides.revoke),
    effective_permissions: computeEffectivePermissions({
      role: rolePermissions,
      grants: overrides.grant,
      revokes: overrides.revoke,
    }),
  };
}

export function keepsUserManagement(rolePermissions: readonly string[], overrides: PermissionOverrides): boolean {
  return computeEffectivePermissions({
    role: rolePermissions,
    grants: overrides.grant,
    revokes: overrides.revoke,
  }).some((key) => key === MANAGE_USERS);
}

export function toSecurityBody(settings: SecuritySettingsRecord): SecuritySettingsBody {
  return {
    require_2fa_all: settings.require2faAll,
    session_idle_minutes: settings.sessionIdleMinutes,
    lockout_attempts: settings.lockoutAttempts,
    lockout_minutes: settings.lockoutMinutes,
  };
}
