import { randomUUID } from "node:crypto";

import { DEFAULT_ROLES } from "@adintel/shared";

import type { MemoryAccessRepository, MemoryAccessUser } from "../../rbac/testing/memory-access-repository";
import type {
  AdminRepository,
  Conflict,
  LastSuperAdmin,
  NewRole,
  NewUser,
  PermissionOverrides,
  RoleInUse,
  RolePatch,
  RoleRecord,
  SecuritySettingsRecord,
  UserListFilter,
  UserPatch,
  UserRecord,
  UserStatus,
} from "../admin.types";

interface MemoryRole {
  id: string;
  code: string;
  name: string;
  require2fa: boolean;
  isSystem: boolean;
}

interface MemoryUserMeta {
  email: string;
  displayName: string;
  status: UserStatus;
  lockedUntil: Date | null;
  roleId: string;
  passwordHash: string;
  lastLoginAt: Date | null;
}

// Keeps the same data as the Pg repository, and writes role permissions, overrides and App Scope through to the
// MemoryAccessRepository, so the access guard sees what an admin changed.
export class MemoryAdminRepository implements AdminRepository {
  readonly roles = new Map<string, MemoryRole>();
  readonly users = new Map<string, MemoryUserMeta>();
  readonly apps = new Set<string>();
  readonly overrideAuthors = new Map<string, string>();
  settings: SecuritySettingsRecord = {
    require2faAll: false,
    sessionIdleMinutes: 720,
    lockoutAttempts: 5,
    lockoutMinutes: 15,
  };

  constructor(private readonly access: MemoryAccessRepository) {
    for (const role of DEFAULT_ROLES) {
      const id = randomUUID();
      this.roles.set(id, { id, code: role.code, name: role.name, require2fa: false, isSystem: true });
    }
  }

  roleByCode(code: string): MemoryRole {
    const role = [...this.roles.values()].find((candidate) => candidate.code === code);
    if (role === undefined) throw new Error(`no role ${code}`);
    return role;
  }

  // Registers the admin side of a user that the test app already added to the access repository.
  seedUser(id: string, email: string, roleCode: string, extra: Partial<MemoryUserMeta> = {}): void {
    this.users.set(id, {
      email,
      displayName: email,
      status: "active",
      lockedUntil: null,
      roleId: this.roleByCode(roleCode).id,
      passwordHash: "seed",
      lastLoginAt: null,
      ...extra,
    });
  }

  listUsers(filter: UserListFilter): Promise<UserRecord[]> {
    const search = filter.search?.toLowerCase();
    const rows = [...this.users.keys()]
      .map((id) => this.record(id))
      .filter((user): user is UserRecord => user !== null)
      .filter(
        (user) =>
          search === undefined ||
          user.email.toLowerCase().includes(search) ||
          user.displayName.toLowerCase().includes(search),
      )
      .filter((user) => filter.afterEmail === undefined || user.email > filter.afterEmail)
      .sort((a, b) => (a.email < b.email ? -1 : 1));
    return Promise.resolve(rows.slice(0, filter.limit));
  }

  findUser(userId: string): Promise<UserRecord | null> {
    return Promise.resolve(this.record(userId));
  }

  createUser(user: NewUser, actorId: string): Promise<UserRecord | Conflict> {
    if ([...this.users.values()].some((existing) => existing.email === user.email)) return Promise.resolve("conflict");
    const id = randomUUID();
    this.users.set(id, {
      email: user.email,
      displayName: user.displayName,
      status: "active",
      lockedUntil: null,
      roleId: user.roleId,
      passwordHash: user.passwordHash,
      lastLoginAt: null,
    });
    this.access.addUser(id, { roleCode: this.requireRole(user.roleId).code });
    void this.replaceOverrides(id, user.overrides, actorId);
    return Promise.resolve(this.requireRecord(id));
  }

  updateUser(userId: string, patch: UserPatch): Promise<UserRecord | LastSuperAdmin | null> {
    const meta = this.users.get(userId);
    if (meta === undefined) return Promise.resolve(null);
    if ((patch.superAdmin === false || patch.status === "disabled") && this.isLastSuperAdmin(userId)) {
      return Promise.resolve("last_super_admin");
    }
    if (patch.displayName !== undefined) meta.displayName = patch.displayName;
    if (patch.status !== undefined) {
      meta.status = patch.status;
      if (patch.status === "active") meta.lockedUntil = null;
    }
    if (patch.roleId !== undefined) meta.roleId = patch.roleId;
    this.access.users.set(userId, {
      ...this.accessUser(userId),
      roleCode: this.requireRole(meta.roleId).code,
      status: meta.status,
      ...(patch.superAdmin === undefined ? {} : { superAdmin: patch.superAdmin }),
    });
    return Promise.resolve(this.requireRecord(userId));
  }

  deleteUser(userId: string): Promise<"deleted" | LastSuperAdmin | null> {
    if (!this.users.has(userId)) return Promise.resolve(null);
    if (this.isLastSuperAdmin(userId)) return Promise.resolve("last_super_admin");
    this.users.delete(userId);
    this.access.users.delete(userId);
    return Promise.resolve("deleted");
  }

  listRoles(): Promise<RoleRecord[]> {
    return Promise.resolve([...this.roles.values()].map((role) => this.roleRecord(role)));
  }

  findRole(roleId: string): Promise<RoleRecord | null> {
    const role = this.roles.get(roleId);
    return Promise.resolve(role === undefined ? null : this.roleRecord(role));
  }

  createRole(role: NewRole): Promise<RoleRecord | Conflict> {
    if (this.nameOrCodeTaken(role.name, role.code, null)) return Promise.resolve("conflict");
    const id = randomUUID();
    const created = { id, code: role.code, name: role.name, require2fa: role.require2fa, isSystem: false };
    this.roles.set(id, created);
    this.access.roles.set(role.code, [...role.permissions]);
    return Promise.resolve(this.roleRecord(created));
  }

  updateRole(roleId: string, patch: RolePatch): Promise<RoleRecord | Conflict | null> {
    const role = this.roles.get(roleId);
    if (role === undefined) return Promise.resolve(null);
    if (this.nameOrCodeTaken(patch.name, null, roleId)) return Promise.resolve("conflict");
    role.name = patch.name;
    role.require2fa = patch.require2fa;
    this.access.roles.set(role.code, [...patch.permissions]);
    return Promise.resolve(this.roleRecord(role));
  }

  deleteRole(roleId: string): Promise<"deleted" | RoleInUse | null> {
    const role = this.roles.get(roleId);
    if (role === undefined) return Promise.resolve(null);
    const inUseBy = this.roleRecord(role).userCount;
    if (inUseBy > 0) return Promise.resolve({ inUseBy });
    this.roles.delete(roleId);
    this.access.roles.delete(role.code);
    return Promise.resolve("deleted");
  }

  loadOverrides(userId: string): Promise<PermissionOverrides> {
    const user = this.access.users.get(userId);
    return Promise.resolve({ grant: [...(user?.grants ?? [])], revoke: [...(user?.revokes ?? [])] });
  }

  replaceOverrides(userId: string, overrides: PermissionOverrides, actorId: string): Promise<void> {
    this.access.users.set(userId, {
      ...this.accessUser(userId),
      grants: [...overrides.grant],
      revokes: [...overrides.revoke],
    });
    this.overrideAuthors.set(userId, actorId);
    return Promise.resolve();
  }

  unknownApps(appIds: string[]): Promise<string[]> {
    return Promise.resolve(appIds.filter((id) => !this.apps.has(id)));
  }

  replaceAppScope(userId: string, allApps: boolean, appIds: string[]): Promise<void> {
    this.access.users.set(userId, { ...this.accessUser(userId), allApps, appIds: [...appIds] });
    return Promise.resolve();
  }

  readSecuritySettings(): Promise<SecuritySettingsRecord> {
    return Promise.resolve({ ...this.settings });
  }

  writeSecuritySettings(settings: SecuritySettingsRecord): Promise<void> {
    this.settings = { ...settings };
    return Promise.resolve();
  }

  private isLastSuperAdmin(userId: string): boolean {
    const active = [...this.users.keys()].filter(
      (id) => this.users.get(id)?.status === "active" && this.access.users.get(id)?.superAdmin === true,
    );
    return active.length === 1 && active[0] === userId;
  }

  private accessUser(userId: string): MemoryAccessUser {
    const user = this.access.users.get(userId);
    if (user === undefined) throw new Error(`no access user ${userId}`);
    return user;
  }

  private requireRole(roleId: string): MemoryRole {
    const role = this.roles.get(roleId);
    if (role === undefined) throw new Error(`no role ${roleId}`);
    return role;
  }

  private requireRecord(userId: string): UserRecord {
    const record = this.record(userId);
    if (record === null) throw new Error(`no user ${userId}`);
    return record;
  }

  private nameOrCodeTaken(name: string, code: string | null, exceptId: string | null): boolean {
    return [...this.roles.values()].some(
      (role) => role.id !== exceptId && (role.name.toLowerCase() === name.toLowerCase() || role.code === code),
    );
  }

  private roleRecord(role: MemoryRole): RoleRecord {
    return {
      ...role,
      require2fa: role.require2fa,
      permissions: [...(this.access.roles.get(role.code) ?? [])],
      userCount: [...this.users.values()].filter((user) => user.roleId === role.id).length,
    };
  }

  private record(userId: string): UserRecord | null {
    const meta = this.users.get(userId);
    if (meta === undefined) return null;
    const access = this.access.users.get(userId);
    return {
      id: userId,
      email: meta.email,
      displayName: meta.displayName,
      status: meta.status,
      lockedUntil: meta.lockedUntil,
      superAdmin: access?.superAdmin ?? false,
      roleId: meta.roleId,
      rolePermissions: [...(this.access.roles.get(this.requireRole(meta.roleId).code) ?? [])],
      twoFactorEnabled: false,
      allApps: access?.allApps ?? false,
      appIds: [...(access?.appIds ?? [])],
      lastLoginAt: meta.lastLoginAt,
    };
  }
}
