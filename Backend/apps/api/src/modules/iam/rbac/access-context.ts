import { AppScope } from "./app-scope";

import type { PermissionKey, RoleLevel } from "@adintel/shared";

export interface AccessSnapshot {
  level: RoleLevel;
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
    readonly level: RoleLevel,
  ) {}

  static fromSnapshot(userId: string, snapshot: AccessSnapshot): AccessContext {
    return new AccessContext(
      userId,
      new Set(snapshot.permissions),
      AppScope.fromAssignment(snapshot.allApps, snapshot.appIds),
      snapshot.level,
    );
  }

  get isSystemAdmin(): boolean {
    return this.level === "system";
  }

  // Reaches Users outside a Team, and may write Roles and Teams.
  get isAdmin(): boolean {
    return this.level === "system" || this.level === "branch";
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
