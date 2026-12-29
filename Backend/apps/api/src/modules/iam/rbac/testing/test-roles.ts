import { DEFAULT_ROLES, PERMISSION_KEYS } from "@adintel/shared";

import type { PermissionKey, RoleLevel } from "@adintel/shared";

export interface TestRole {
  code: string;
  name: string;
  level: RoleLevel;
  permissions: readonly PermissionKey[];
  isSystem: boolean;
}

// The default Roles, plus the two ends that most specs need: one that only reads and one that holds everything
// without being a System Admin.
export const TEST_ROLES: readonly TestRole[] = [
  ...DEFAULT_ROLES.map((role) => ({ ...role, isSystem: true })),
  { code: "admin", name: "Admin", level: "branch", permissions: PERMISSION_KEYS, isSystem: false },
  {
    code: "viewer",
    name: "Viewer",
    level: "member",
    permissions: ["overview.view", "campaigns.view", "creatives.view", "insights.view"],
    isSystem: false,
  },
];
