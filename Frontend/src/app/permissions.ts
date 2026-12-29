import { useMe } from "./api";

export type PermissionKey =
  | "overview.view"
  | "campaigns.view"
  | "creatives.view"
  | "insights.view"
  | "data_health.view"
  | "connections.view"
  | "connections.manage"
  | "formulas.view"
  | "formulas.manage"
  | "fx.view"
  | "fx.override"
  | "users.view"
  | "users.create"
  | "users.update"
  | "users.delete"
  | "roles.view"
  | "roles.create"
  | "roles.update"
  | "roles.delete"
  | "teams.view"
  | "teams.manage"
  | "security.manage"
  | "audit.view"
  | "export_keys.manage";

export interface Access {
  ready: boolean;
  userId: string | null;
  isSystemAdmin: boolean;
  isAdmin: boolean;
  allApps: boolean;
  holds: (key: string) => boolean;
  canAny: (keys: readonly PermissionKey[]) => boolean;
}

// Hides what the signed-in User cannot use. The API checks every request again; this is not a security layer.
export const useAccess = (): Access => {
  const me = useMe().data;
  const holds = (key: string): boolean => me?.permissions.includes(key) ?? false;
  return {
    ready: me !== undefined,
    userId: me?.id ?? null,
    isSystemAdmin: me?.role_level === "system",
    isAdmin: me?.role_level === "system" || me?.role_level === "branch",
    allApps: me?.app_scope.all ?? false,
    holds,
    canAny: (keys) => keys.some(holds),
  };
};
