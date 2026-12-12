import { useMe } from "../../../../app/api";

export type SettingsPermission =
  "connections.view" | "connections.manage" | "formulas.view" | "formulas.manage" | "fx.view" | "fx.override";

export interface PermissionState {
  allowed: boolean;
  readOnly: boolean;
}

export const useCan = (permission: SettingsPermission): PermissionState => {
  const me = useMe();
  const allowed = me.data?.permissions.includes(permission) ?? false;
  return { allowed, readOnly: me.isSuccess && !allowed };
};
