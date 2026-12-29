import { computeEffectivePermissions, PERMISSION_KEYS } from "@adintel/shared";

import type { PermissionOverrides, RoleRecord, SecuritySettingsRecord, UserRecord } from "./admin.types";
import type { TeamRecord } from "./teams.types";
import type {
  PermissionOverrides as OverridesBody,
  Role,
  SecuritySettings,
  TeamPerson,
  TeamRef,
  User,
  UserAppScope,
  UserOverrides,
} from "../../../openapi/contract/access.contract";
import type { AppScope } from "../../../openapi/contract/auth.contract";

type Body<T> = { [K in keyof T]: T[K] };

export type UserBody = Omit<Body<User>, "app_scope" | "teams"> & { app_scope: Body<AppScope>; teams: Body<TeamRef>[] };
export type RoleBody = Body<Role>;
export type TeamBody = Body<TeamRef> & Record<"leaders" | "members", Body<TeamPerson>[]>;
export type UserOverridesBody = Body<UserOverrides>;
export type UserAppScopeBody = Body<UserAppScope>;
export type SecuritySettingsBody = Body<SecuritySettings>;
export type OverridesPayload = Body<OverridesBody>;

export function toUserBody(user: UserRecord, now: Date): UserBody {
  const locked = user.status === "active" && user.lockedUntil !== null && user.lockedUntil > now;
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    status: locked ? "locked" : user.status,
    role_ids: [user.roleId],
    role_level: user.level,
    teams: user.teams,
    two_factor_enabled: user.twoFactorEnabled,
    app_scope: user.level === "system" ? { all: true, app_ids: [] } : { all: user.allApps, app_ids: [...user.appIds] },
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
    level: role.level,
    permissions: role.level === "system" ? [...PERMISSION_KEYS] : catalogOrder(role.permissions),
    user_count: role.userCount,
    is_system: role.isSystem,
  };
}

export function toTeamBody(team: TeamRecord): TeamBody {
  const person = (user: TeamRecord["leaders"][number]): TeamBody["leaders"][number] => ({
    id: user.id,
    email: user.email,
    display_name: user.displayName,
  });
  return { id: team.id, name: team.name, leaders: team.leaders.map(person), members: team.members.map(person) };
}

export function toOverridesBody(
  user: Pick<UserRecord, "id" | "level" | "rolePermissions">,
  overrides: PermissionOverrides,
): UserOverridesBody {
  return {
    user_id: user.id,
    grant: catalogOrder(overrides.grant),
    revoke: catalogOrder(overrides.revoke),
    effective_permissions: computeEffectivePermissions({
      level: user.level,
      role: user.rolePermissions,
      grants: overrides.grant,
      revokes: overrides.revoke,
    }),
  };
}

export function toSecurityBody(settings: SecuritySettingsRecord): SecuritySettingsBody {
  return {
    require_2fa_all: settings.require2faAll,
    session_idle_minutes: settings.sessionIdleMinutes,
    lockout_attempts: settings.lockoutAttempts,
    lockout_minutes: settings.lockoutMinutes,
  };
}
