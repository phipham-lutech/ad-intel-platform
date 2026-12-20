import { PERMISSION_KEYS } from "./catalog";

import type { PermissionKey } from "./catalog";

export interface DefaultRole {
  code: string;
  name: string;
  description: string;
  permissions: readonly PermissionKey[];
}

function inCatalogOrder(keys: readonly PermissionKey[]): readonly PermissionKey[] {
  const wanted = new Set<PermissionKey>(keys);
  return PERMISSION_KEYS.filter((key) => wanted.has(key));
}

const VIEWER = inCatalogOrder(["overview.view", "campaigns.view", "creatives.view", "insights.view"]);

const OPERATOR = inCatalogOrder([
  ...VIEWER,
  "data_health.view",
  "data_health.release_hold",
  "data_health.run_backfill",
  "insights.review",
  "creatives.edit_attributes",
  "creatives.merge_split",
  "campaigns.request_recommendation",
  "creatives.request_recommendation",
]);

// Spec section 5: a role is only a default bundle, every permission can still be granted or revoked per User.
export const DEFAULT_ROLES: readonly DefaultRole[] = [
  {
    code: "viewer",
    name: "Viewer",
    description: "Read dashboard, Campaign, Creative and Insight",
    permissions: VIEWER,
  },
  {
    code: "operator",
    name: "Operator",
    description: "Review Insights, merge or split Creatives, edit attributes, release holds, request Recommendations",
    permissions: OPERATOR,
  },
  { code: "admin", name: "Admin", description: "Full administration", permissions: PERMISSION_KEYS },
];

export function defaultRolePermissions(code: string): readonly PermissionKey[] {
  const role = DEFAULT_ROLES.find((candidate) => candidate.code === code);
  if (!role) throw new Error(`not a default role: ${code}`);
  return role.permissions;
}
