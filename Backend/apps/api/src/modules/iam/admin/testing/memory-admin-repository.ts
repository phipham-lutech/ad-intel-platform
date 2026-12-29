import { randomUUID } from "node:crypto";

import { TEST_ROLES } from "../../rbac/testing/test-roles";

import type { MemoryAccessRepository, MemoryAccessUser } from "../../rbac/testing/memory-access-repository";
import type {
  AdminRepository,
  Conflict,
  LastSystemAdmin,
  NewRole,
  NewUser,
  PermissionOverrides,
  RoleInUse,
  RolePatch,
  RoleRecord,
  SecuritySettingsRecord,
  UserListFilter,
  UserPatch,
  UserReach,
  UserRecord,
  UserStatus,
} from "../admin.types";
import type { TeamInputRecord } from "../teams.types";
import type { RoleLevel } from "@adintel/shared";

interface MemoryRole {
  id: string;
  code: string;
  name: string;
  require2fa: boolean;
  isSystem: boolean;
  level: RoleLevel;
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
  readonly teams = new Map<string, TeamInputRecord>();
  readonly apps = new Set<string>();
  readonly overrideAuthors = new Map<string, string>();
  settings: SecuritySettingsRecord = {
    require2faAll: false,
    sessionIdleMinutes: 720,
    lockoutAttempts: 5,
    lockoutMinutes: 15,
  };

  constructor(private readonly access: MemoryAccessRepository) {
    for (const role of TEST_ROLES) {
      const id = randomUUID();
      this.roles.set(id, { ...role, id, require2fa: false });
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
      .filter((user) => this.reaches(filter, user.id))
      .filter((user) => filter.afterEmail === undefined || user.email > filter.afterEmail)
      .sort((a, b) => (a.email < b.email ? -1 : 1));
    return Promise.resolve(rows.slice(0, filter.limit));
  }

  findUser(userId: string, reach: UserReach = {}): Promise<UserRecord | null> {
    return Promise.resolve(this.reaches(reach, userId) ? this.record(userId) : null);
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

  updateUser(userId: string, patch: UserPatch): Promise<UserRecord | LastSystemAdmin | null> {
    const meta = this.users.get(userId);
    if (meta === undefined) return Promise.resolve(null);
    const leaves =
      patch.status === "disabled" || (patch.roleId !== undefined && this.requireRole(patch.roleId).level !== "system");
    if (leaves && this.isLastSystemAdmin(userId)) {
      return Promise.resolve("last_system_admin");
    }
    if (patch.displayName !== undefined) meta.displayName = patch.displayName;
    if (patch.status !== undefined) {
      meta.status = patch.status;
      if (patch.status === "active") meta.lockedUntil = null;
    }
    if (patch.roleId !== undefined) {
      meta.roleId = patch.roleId;
      this.leaveUnfitTeams(userId, this.requireRole(patch.roleId).level);
    }
    this.access.users.set(userId, {
      ...this.accessUser(userId),
      roleCode: this.requireRole(meta.roleId).code,
      status: meta.status,
    });
    return Promise.resolve(this.requireRecord(userId));
  }

  deleteUser(userId: string): Promise<"deleted" | LastSystemAdmin | null> {
    if (!this.users.has(userId)) return Promise.resolve(null);
    if (this.isLastSystemAdmin(userId)) return Promise.resolve("last_system_admin");
    this.users.delete(userId);
    this.leaveUnfitTeams(userId, null);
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
    const created = {
      id,
      code: role.code,
      name: role.name,
      require2fa: role.require2fa,
      isSystem: false,
      level: role.level,
    };
    this.roles.set(id, created);
    this.access.roles.set(role.code, [...role.permissions]);
    this.access.levels.set(role.code, role.level);
    return Promise.resolve(this.roleRecord(created));
  }

  updateRole(roleId: string, patch: RolePatch): Promise<RoleRecord | Conflict | RoleInUse | null> {
    const role = this.roles.get(roleId);
    if (role === undefined) return Promise.resolve(null);
    const inUseBy = this.roleRecord(role).userCount;
    if (patch.level !== role.level && inUseBy > 0) return Promise.resolve({ inUseBy });
    if (this.nameOrCodeTaken(patch.name, null, roleId)) return Promise.resolve("conflict");
    role.level = patch.level;
    this.access.levels.set(role.code, patch.level);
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

  private isLastSystemAdmin(userId: string): boolean {
    const active = [...this.users.keys()].filter(
      (id) => this.users.get(id)?.status === "active" && this.record(id)?.level === "system",
    );
    return active.length === 1 && active[0] === userId;
  }

  private reaches(reach: UserReach, userId: string): boolean {
    const { ledBy } = reach;
    if (ledBy === undefined) return true;
    return [...this.teams.values()].some((team) => team.leaderIds.includes(ledBy) && team.memberIds.includes(userId));
  }

  private leaveUnfitTeams(userId: string, level: RoleLevel | null): void {
    for (const team of this.teams.values()) {
      if (level !== "leader") team.leaderIds = team.leaderIds.filter((id) => id !== userId);
      if (level !== "member") team.memberIds = team.memberIds.filter((id) => id !== userId);
    }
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
      roleId: meta.roleId,
      level: this.requireRole(meta.roleId).level,
      rolePermissions: [...(this.access.roles.get(this.requireRole(meta.roleId).code) ?? [])],
      twoFactorEnabled: false,
      allApps: access?.allApps ?? false,
      appIds: [...(access?.appIds ?? [])],
      lastLoginAt: meta.lastLoginAt,
      teams: [...this.teams.entries()]
        .filter(([, team]) => team.leaderIds.includes(userId) || team.memberIds.includes(userId))
        .map(([id, team]) => ({ id, name: team.name })),
    };
  }
}
