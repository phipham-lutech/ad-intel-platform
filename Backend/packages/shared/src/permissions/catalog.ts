export const PERMISSION_CATALOG = {
  overview: ["view"],
  campaigns: ["view", "request_recommendation"],
  creatives: ["view", "edit_attributes", "merge_split", "request_recommendation"],
  insights: ["view", "review"],
  data_health: ["view", "release_hold", "run_backfill"],
  connections: ["view", "manage"],
  formulas: ["view", "manage"],
  fx: ["view", "override"],
  users: ["view", "create", "update", "delete"],
  roles: ["view", "create", "update", "delete"],
  teams: ["view", "manage"],
  security: ["manage"],
  audit: ["view"],
  export_keys: ["manage"],
} as const satisfies Record<string, readonly string[]>;

export type PermissionCatalog = typeof PERMISSION_CATALOG;
export type PermissionFeature = keyof PermissionCatalog;
export type PermissionAction<F extends PermissionFeature> = PermissionCatalog[F][number];
export type PermissionKey = { [F in PermissionFeature]: `${F}.${PermissionAction<F>}` }[PermissionFeature];

export interface PermissionDescriptor {
  key: PermissionKey;
  feature: PermissionFeature;
  action: string;
  sensitive: boolean;
}

// Routes behind these need step-up (FR-IAM-03: credentials, Formula Version, User/Role, security flags; contract v1
// also marks FX override and API keys). The permission matrix shows them as sensitive.
export const SENSITIVE_PERMISSIONS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  "connections.manage",
  "formulas.manage",
  "fx.override",
  "users.create",
  "users.update",
  "users.delete",
  "roles.create",
  "roles.update",
  "roles.delete",
  "teams.manage",
  "security.manage",
  "export_keys.manage",
]);

const FEATURES = Object.keys(PERMISSION_CATALOG) as PermissionFeature[];

export function permissionKey<F extends PermissionFeature>(feature: F, action: PermissionAction<F>): PermissionKey {
  return `${feature}.${action}` as PermissionKey;
}

export const PERMISSION_KEYS: readonly PermissionKey[] = FEATURES.flatMap((feature) =>
  PERMISSION_CATALOG[feature].map((action) => `${feature}.${action}` as PermissionKey),
);

export const PERMISSIONS: readonly PermissionDescriptor[] = FEATURES.flatMap((feature) =>
  PERMISSION_CATALOG[feature].map((action) => {
    const key = `${feature}.${action}` as PermissionKey;
    return { key, feature, action, sensitive: SENSITIVE_PERMISSIONS.has(key) };
  }),
);

const KEY_SET: ReadonlySet<string> = new Set<string>(PERMISSION_KEYS);

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === "string" && KEY_SET.has(value);
}
