import { useAccess } from "../../../../app/permissions";

import type { PermissionKey } from "../../../../app/permissions";

export interface PermissionState {
  allowed: boolean;
  readOnly: boolean;
}

export const useCan = (permission: PermissionKey): PermissionState => {
  const access = useAccess();
  const allowed = access.holds(permission);
  return { allowed, readOnly: access.ready && !allowed };
};
