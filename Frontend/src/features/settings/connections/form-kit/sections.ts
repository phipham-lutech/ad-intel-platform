import type { PermissionKey } from "../../../../app/permissions";

export const SETTINGS_SECTIONS = [
  { key: "connections", to: "/settings/connections", permission: "connections.view" },
  { key: "aiModels", to: "/settings/ai-models", permission: "connections.view" },
  { key: "apps", to: "/settings/apps", permission: "connections.view" },
  { key: "naming", to: "/settings/naming", permission: "connections.view" },
  { key: "formula", to: "/settings/formula", permission: "formulas.view" },
  { key: "fx", to: "/settings/fx", permission: "fx.view" },
  { key: "users", to: "/settings/users", permission: "users.view" },
  { key: "roles", to: "/settings/roles", permission: "roles.view" },
  { key: "security", to: "/settings/security", permission: "security.manage" },
  { key: "audit", to: "/settings/audit", permission: "audit.view" },
  { key: "apiKeys", to: "/settings/api-keys", permission: "export_keys.manage" },
] as const satisfies readonly { key: string; to: string; permission: PermissionKey }[];
