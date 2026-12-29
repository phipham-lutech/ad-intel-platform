import { PERMISSION_KEYS } from "./catalog";

import type { PermissionKey } from "./catalog";

export interface EffectivePermissionInput {
  role: Iterable<string>;
  grants: Iterable<string>;
  revokes: Iterable<string>;
  superAdmin?: boolean;
}

// FR-IAM-05: effective = role permissions union grants, minus revokes. Keys outside the catalog are dropped,
// and the result follows catalog order so equal sets always serialise the same way. A Super Admin holds the whole
// catalog, so a permission added in code reaches them without a migration (ADR 0018).
export function computeEffectivePermissions(input: EffectivePermissionInput): PermissionKey[] {
  if (input.superAdmin === true) return [...PERMISSION_KEYS];
  const allowed = new Set<string>([...input.role, ...input.grants]);
  for (const revoked of input.revokes) allowed.delete(revoked);
  return PERMISSION_KEYS.filter((key) => allowed.has(key));
}
