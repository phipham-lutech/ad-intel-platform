import { TEST_ROLES } from "./test-roles";

import type { AccessRecord, AccessRepository } from "../access.repository";
import type { RoleLevel } from "@adintel/shared";

export interface MemoryAccessUser {
  roleCode: string;
  grants?: string[];
  revokes?: string[];
  allApps?: boolean;
  appIds?: string[];
  status?: "active" | "disabled";
  // The role or the system flag forces 2FA, and the user has not enrolled.
  mustEnrolTwoFactor?: boolean;
}

export class MemoryAccessRepository implements AccessRepository {
  readonly roles = new Map<string, string[]>(TEST_ROLES.map((role) => [role.code, [...role.permissions]]));
  readonly levels = new Map<string, RoleLevel>(TEST_ROLES.map((role) => [role.code, role.level]));
  readonly users = new Map<string, MemoryAccessUser>();
  loads = 0;

  addUser(userId: string, user: MemoryAccessUser): void {
    this.users.set(userId, user);
  }

  loadAccessRecord(userId: string): Promise<AccessRecord | null> {
    this.loads += 1;
    const user = this.users.get(userId);
    if (user === undefined || user.status === "disabled") return Promise.resolve(null);
    return Promise.resolve({
      level: this.levels.get(user.roleCode) ?? "member",
      rolePermissions: [...(this.roles.get(user.roleCode) ?? [])],
      grants: [...(user.grants ?? [])],
      revokes: [...(user.revokes ?? [])],
      allApps: user.allApps ?? false,
      appIds: [...(user.appIds ?? [])],
    });
  }
}
