import { DEFAULT_ROLES } from "@adintel/shared";

import type { AccessRecord, AccessRepository } from "../access.repository";

export interface MemoryAccessUser {
  superAdmin?: boolean;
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
  readonly roles = new Map<string, string[]>(DEFAULT_ROLES.map((role) => [role.code, [...role.permissions]]));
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
      superAdmin: user.superAdmin ?? false,
      rolePermissions: [...(this.roles.get(user.roleCode) ?? [])],
      grants: [...(user.grants ?? [])],
      revokes: [...(user.revokes ?? [])],
      allApps: user.allApps ?? false,
      appIds: [...(user.appIds ?? [])],
    });
  }
}
