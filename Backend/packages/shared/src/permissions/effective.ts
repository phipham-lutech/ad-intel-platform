import { PERMISSION_KEYS } from "./catalog";

import type { PermissionKey } from "./catalog";

export interface EffectivePermissionInput {
  role: Iterable<string>;
  grants: Iterable<string>;
  revokes: Iterable<string>;
}

// FR-IAM-05: effective = role permissions union grants, minus revokes. Keys outside the catalog are dropped,
// and the result follows catalog order so equal sets always serialise the same way.
export function computeEffectivePermissions(input: EffectivePermissionInput): PermissionKey[] {
  const allowed = new Set<string>([...input.role, ...input.grants]);
  for (const revoked of input.revokes) allowed.delete(revoked);
  return PERMISSION_KEYS.filter((key) => allowed.has(key));
}
