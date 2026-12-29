export const ADMIN_REPOSITORY = Symbol("ADMIN_REPOSITORY");

export type UserStatus = "active" | "disabled";

export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  status: UserStatus;
  lockedUntil: Date | null;
  superAdmin: boolean;
  roleId: string;
  rolePermissions: string[];
  twoFactorEnabled: boolean;
  allApps: boolean;
  appIds: string[];
  lastLoginAt: Date | null;
}

export interface RoleRecord {
  id: string;
  code: string;
  name: string;
  require2fa: boolean;
  isSystem: boolean;
  permissions: string[];
  userCount: number;
}

export interface UserListFilter {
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
  superAdmin?: boolean;
}

export interface NewRole {
  code: string;
  name: string;
  require2fa: boolean;
  permissions: string[];
}

export interface RolePatch {
  name: string;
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
// The write would leave no active Super Admin; nothing was changed.
export type LastSuperAdmin = "last_super_admin";
export interface RoleInUse {
  inUseBy: number;
}

export interface AdminRepository {
  listUsers(filter: UserListFilter): Promise<UserRecord[]>;
  findUser(userId: string): Promise<UserRecord | null>;
  createUser(user: NewUser, actorId: string): Promise<UserRecord | Conflict>;
  updateUser(userId: string, patch: UserPatch): Promise<UserRecord | LastSuperAdmin | null>;
  // Keeps the row for the audit log and every table that names the User, and clears credentials and access.
  deleteUser(userId: string, actorId: string): Promise<"deleted" | LastSuperAdmin | null>;

  listRoles(): Promise<RoleRecord[]>;
  findRole(roleId: string): Promise<RoleRecord | null>;
  createRole(role: NewRole): Promise<RoleRecord | Conflict>;
  updateRole(roleId: string, patch: RolePatch): Promise<RoleRecord | Conflict | null>;
  deleteRole(roleId: string): Promise<"deleted" | RoleInUse | null>;

  loadOverrides(userId: string): Promise<PermissionOverrides>;
  replaceOverrides(userId: string, overrides: PermissionOverrides, actorId: string): Promise<void>;

  // The ids in appIds that no App row has.
  unknownApps(appIds: string[]): Promise<string[]>;
  replaceAppScope(userId: string, allApps: boolean, appIds: string[]): Promise<void>;

  readSecuritySettings(): Promise<SecuritySettingsRecord>;
  writeSecuritySettings(settings: SecuritySettingsRecord, actorId: string): Promise<void>;
}
