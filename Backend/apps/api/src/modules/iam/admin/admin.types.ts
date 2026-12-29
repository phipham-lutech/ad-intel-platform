import type { RoleLevel } from "@adintel/shared";

export const ADMIN_REPOSITORY = Symbol("ADMIN_REPOSITORY");

export type UserStatus = "active" | "disabled";

export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  status: UserStatus;
  lockedUntil: Date | null;
  roleId: string;
  level: RoleLevel;
  rolePermissions: string[];
  twoFactorEnabled: boolean;
  allApps: boolean;
  appIds: string[];
  lastLoginAt: Date | null;
  // Led for a Leader, belonged to for a member.
  teams: TeamRef[];
}

export interface TeamRef {
  id: string;
  name: string;
}

export interface RoleRecord {
  id: string;
  code: string;
  name: string;
  require2fa: boolean;
  isSystem: boolean;
  level: RoleLevel;
  permissions: string[];
  userCount: number;
}

// Only the members of Teams that this User leads.
export interface UserReach {
  ledBy?: string;
}

export interface UserListFilter extends UserReach {
  search?: string;
  afterEmail?: string;
  limit: number;
}

export interface NewUser {
  email: string;
  displayName: string;
  passwordHash: string;
  roleId: string;
  overrides: PermissionOverrides;
}

export interface UserPatch {
  displayName?: string;
  status?: UserStatus;
  roleId?: string;
}

export interface NewRole {
  code: string;
  name: string;
  level: RoleLevel;
  require2fa: boolean;
  permissions: string[];
}

export interface RolePatch {
  name: string;
  level: RoleLevel;
  require2fa: boolean;
  permissions: string[];
}

export interface PermissionOverrides {
  grant: string[];
  revoke: string[];
}

export interface SecuritySettingsRecord {
  require2faAll: boolean;
  sessionIdleMinutes: number;
  lockoutAttempts: number;
  lockoutMinutes: number;
}

export type Conflict = "conflict";
// The write would leave no active System Admin; nothing was changed.
export type LastSystemAdmin = "last_system_admin";
export interface RoleInUse {
  inUseBy: number;
}

export interface AdminRepository {
  listUsers(filter: UserListFilter): Promise<UserRecord[]>;
  findUser(userId: string, reach?: UserReach): Promise<UserRecord | null>;
  createUser(user: NewUser, actorId: string): Promise<UserRecord | Conflict>;
  // A new Role that no longer fits the Teams of the User takes them out of those Teams.
  updateUser(userId: string, patch: UserPatch): Promise<UserRecord | LastSystemAdmin | null>;
  // Keeps the row for the audit log and every table that names the User, and clears credentials and access.
  deleteUser(userId: string, actorId: string): Promise<"deleted" | LastSystemAdmin | null>;

  listRoles(): Promise<RoleRecord[]>;
  findRole(roleId: string): Promise<RoleRecord | null>;
  createRole(role: NewRole): Promise<RoleRecord | Conflict>;
  // RoleInUse when the level would change while somebody holds the Role.
  updateRole(roleId: string, patch: RolePatch): Promise<RoleRecord | Conflict | RoleInUse | null>;
  deleteRole(roleId: string): Promise<"deleted" | RoleInUse | null>;

  loadOverrides(userId: string): Promise<PermissionOverrides>;
  replaceOverrides(userId: string, overrides: PermissionOverrides, actorId: string): Promise<void>;

  // The ids in appIds that no App row has.
  unknownApps(appIds: string[]): Promise<string[]>;
  replaceAppScope(userId: string, allApps: boolean, appIds: string[]): Promise<void>;

  readSecuritySettings(): Promise<SecuritySettingsRecord>;
  writeSecuritySettings(settings: SecuritySettingsRecord, actorId: string): Promise<void>;
}
