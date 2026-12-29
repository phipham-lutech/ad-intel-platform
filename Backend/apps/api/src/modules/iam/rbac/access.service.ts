import { computeEffectivePermissions } from "@adintel/shared";
import { Inject, Injectable } from "@nestjs/common";

import { AccessContext } from "./access-context";
import { ACCESS_CACHE } from "./access.cache";
import { ACCESS_REPOSITORY } from "./access.repository";

import type { AccessSnapshot } from "./access-context";
import type { AccessCache } from "./access.cache";
import type { AccessRepository } from "./access.repository";
import type { PermissionKey } from "@adintel/shared";

@Injectable()
export class AccessService {
  constructor(
    @Inject(ACCESS_REPOSITORY) private readonly repository: AccessRepository,
    @Inject(ACCESS_CACHE) private readonly cache: AccessCache,
  ) {}

  // Null when the user does not exist or is disabled.
  async accessFor(userId: string): Promise<AccessContext | null> {
    const snapshot = await this.cache.load(userId, () => this.loadSnapshot(userId));
    return snapshot === null ? null : AccessContext.fromSnapshot(userId, snapshot);
  }

  async effectivePermissions(userId: string): Promise<PermissionKey[]> {
    const access = await this.accessFor(userId);
    return access === null ? [] : [...access.permissions];
  }

  // Call after a User's role assignment, permission overrides, App Scope, status or Super Admin flag changes.
  invalidateUser(userId: string): Promise<void> {
    return this.cache.invalidateUser(userId);
  }

  // Call after the permissions of a Role change: every user holding it is affected.
  invalidateAllUsers(): Promise<void> {
    return this.cache.invalidateAll();
  }

  private async loadSnapshot(userId: string): Promise<AccessSnapshot | null> {
    const record = await this.repository.loadAccessRecord(userId);
    if (record === null) return null;
    return {
      superAdmin: record.superAdmin,
      permissions: computeEffectivePermissions({
        superAdmin: record.superAdmin,
        role: record.rolePermissions,
        grants: record.grants,
        revokes: record.revokes,
      }),
      allApps: record.superAdmin || record.allApps,
      appIds: record.superAdmin ? [] : [...record.appIds].sort(),
    };
  }
}
