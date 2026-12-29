import { AppScope } from "./app-scope";

import type { PermissionKey } from "@adintel/shared";

export interface AccessSnapshot {
  superAdmin: boolean;
  permissions: PermissionKey[];
  allApps: boolean;
  appIds: string[];
}

// What the guard attaches to the request: who, what they may do, and which Apps they may see.
export class AccessContext {
  private constructor(
    readonly userId: string,
    private readonly granted: ReadonlySet<PermissionKey>,
    readonly appScope: AppScope,
    readonly isSuperAdmin: boolean,
  ) {}

  static fromSnapshot(userId: string, snapshot: AccessSnapshot): AccessContext {
    return new AccessContext(
      userId,
      new Set(snapshot.permissions),
      AppScope.fromAssignment(snapshot.allApps, snapshot.appIds),
      snapshot.superAdmin,
    );
  }

  get permissions(): readonly PermissionKey[] {
    return [...this.granted];
  }

  can(permission: PermissionKey): boolean {
    return this.granted.has(permission);
  }

  canAny(permissions: readonly PermissionKey[]): boolean {
    return permissions.some((permission) => this.granted.has(permission));
  }
}
