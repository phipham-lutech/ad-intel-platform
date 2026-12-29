import { PERMISSION_KEYS } from "./catalog";

import type { PermissionKey } from "./catalog";

// Whom the holders of a Role manage (ADR 0019). system: everybody. branch: everybody but the system level.
// leader: the members of the Teams they lead. member: nobody.
export const ROLE_LEVELS = ["system", "branch", "leader", "member"] as const;
export type RoleLevel = (typeof ROLE_LEVELS)[number];

export interface DefaultRole {
  code: string;
  name: string;
  description: string;
  level: RoleLevel;
  permissions: readonly PermissionKey[];
}

function inCatalogOrder(keys: readonly PermissionKey[]): readonly PermissionKey[] {
  const wanted = new Set<PermissionKey>(keys);
  return PERMISSION_KEYS.filter((key) => wanted.has(key));
}

const SYSTEM_ADMIN_ONLY: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  "data_health.view",
  "data_health.release_hold",
  "data_health.run_backfill",
  "audit.view",
  "export_keys.manage",
  "security.manage",
]);

const OPERATOR = inCatalogOrder([
  "overview.view",
  "campaigns.view",
  "campaigns.request_recommendation",
  "creatives.view",
  "creatives.edit_attributes",
  "creatives.merge_split",
  "creatives.request_recommendation",
  "insights.view",
  "insights.review",
]);

// A role is only a default bundle, every permission can still be granted or revoked per User. System Admin stores no
// permissions: its level alone gives the whole catalog.
export const DEFAULT_ROLES: readonly DefaultRole[] = [
  {
    code: "system_admin",
    name: "System Admin",
    description: "Manages and sees everything",
    level: "system",
    permissions: [],
  },
  {
    code: "branch_admin",
    name: "Branch Admin",
    description: "Manages everything except Data Health, audit, API keys and security",
    level: "branch",
    permissions: PERMISSION_KEYS.filter((key) => !SYSTEM_ADMIN_ONLY.has(key)),
  },
  {
    code: "leader",
    name: "Leader",
    description: "Does what an Operator does and manages the Operators of their Teams",
    level: "leader",
    permissions: inCatalogOrder([...OPERATOR, "users.view", "users.update", "teams.view"]),
  },
  {
    code: "operator",
    name: "Operator",
    description: "Reviews Insights, merges or splits Creatives, edits attributes, requests Recommendations",
    level: "member",
    permissions: OPERATOR,
  },
];

export function defaultRolePermissions(code: string): readonly PermissionKey[] {
  const role = DEFAULT_ROLES.find((candidate) => candidate.code === code);
  if (!role) throw new Error(`not a default role: ${code}`);
  return role.permissions;
}
