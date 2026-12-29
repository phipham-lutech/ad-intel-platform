import type { Schemas } from "../../../../api/client";

const CATALOG_TABLE: readonly (readonly [string, readonly string[]])[] = [
  ["overview", ["view"]],
  ["campaigns", ["view", "request_recommendation"]],
  ["creatives", ["view", "edit_attributes", "merge_split", "request_recommendation"]],
  ["insights", ["view", "review"]],
  ["data_health", ["view", "release_hold", "run_backfill"]],
  ["connections", ["view", "manage"]],
  ["formulas", ["view", "manage"]],
  ["fx", ["view", "override"]],
  ["users", ["view", "create", "update", "delete"]],
  ["roles", ["view", "create", "update", "delete"]],
  ["teams", ["view", "manage"]],
  ["security", ["manage"]],
  ["audit", ["view"]],
  ["export_keys", ["manage"]],
];

const SENSITIVE_KEYS = new Set(["fx.override"]);
const SENSITIVE_ACTIONS = new Set(["manage", "create", "update", "delete"]);

export const PERMISSION_CATALOG: Schemas["PermissionEntry"][] = CATALOG_TABLE.flatMap(([feature, actions]) =>
  actions.map((action) => ({
    key: `${feature}.${action}`,
    feature,
    action,
    sensitive: SENSITIVE_ACTIONS.has(action) || SENSITIVE_KEYS.has(`${feature}.${action}`),
  })),
);

export const ALL_KEYS = PERMISSION_CATALOG.map((entry) => entry.key);
const VIEWER_KEYS = ["overview.view", "campaigns.view", "creatives.view", "insights.view"];
const OPERATOR_KEYS = [
  ...VIEWER_KEYS,
  "campaigns.request_recommendation",
  "creatives.edit_attributes",
  "creatives.merge_split",
  "creatives.request_recommendation",
  "insights.review",
];
const SYSTEM_ADMIN_ONLY = ["data_health", "security", "audit", "export_keys"];

export const ROLE_IDS = {
  systemAdmin: "5a1d0c10-0000-4000-8000-000000000001",
  branchAdmin: "5a1d0c10-0000-4000-8000-000000000004",
  leader: "5a1d0c10-0000-4000-8000-000000000005",
  operator: "5a1d0c10-0000-4000-8000-000000000002",
  viewer: "5a1d0c10-0000-4000-8000-000000000003",
} as const;

export const seedRoles = (): Schemas["Role"][] => [
  {
    id: ROLE_IDS.systemAdmin,
    name: "System Admin",
    level: "system",
    require_2fa: true,
    permissions: [...ALL_KEYS],
    user_count: 1,
    is_system: true,
  },
  {
    id: ROLE_IDS.branchAdmin,
    name: "Branch Admin",
    level: "branch",
    require_2fa: false,
    permissions: PERMISSION_CATALOG.filter((entry) => !SYSTEM_ADMIN_ONLY.includes(entry.feature)).map(({ key }) => key),
    user_count: 1,
    is_system: true,
  },
  {
    id: ROLE_IDS.leader,
    name: "Leader",
    level: "leader",
    require_2fa: false,
    permissions: [...OPERATOR_KEYS, "users.view", "users.update", "teams.view"],
    user_count: 1,
    is_system: true,
  },
  {
    id: ROLE_IDS.operator,
    name: "Operator",
    level: "member",
    require_2fa: false,
    permissions: [...OPERATOR_KEYS],
    user_count: 2,
    is_system: true,
  },
  {
    id: ROLE_IDS.viewer,
    name: "viewer",
    level: "member",
    require_2fa: false,
    permissions: [...VIEWER_KEYS],
    user_count: 1,
    is_system: false,
  },
];

const APP_IDS = [
  "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b11",
  "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b12",
  "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b13",
];

export const ME_USER_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01";
export const LEADER_USER_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b05";

export const seedUsers = (): Schemas["User"][] => [
  {
    id: ME_USER_ID,
    email: "linh.nguyen@lutech.vn",
    display_name: "Nguyễn Linh",
    status: "active",
    role_ids: [ROLE_IDS.systemAdmin],
    two_factor_enabled: true,
    app_scope: { all: true, app_ids: [] },
    role_level: "system",
    teams: [],
    last_login_at: "2026-12-13T08:42:00+07:00",
  },
  {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b02",
    email: "minh.tran@lutech.vn",
    display_name: "Trần Minh",
    status: "active",
    role_ids: [ROLE_IDS.operator],
    two_factor_enabled: false,
    app_scope: { all: false, app_ids: [APP_IDS[0] ?? "", APP_IDS[1] ?? ""] },
    role_level: "member",
    teams: [],
    last_login_at: "2026-12-12T17:05:00+07:00",
  },
  {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b03",
    email: "hoa.le@lutech.vn",
    display_name: "Lê Hòa",
    status: "locked",
    role_ids: [ROLE_IDS.operator],
    two_factor_enabled: true,
    app_scope: { all: false, app_ids: [APP_IDS[2] ?? ""] },
    role_level: "member",
    teams: [],
    last_login_at: null,
  },
  {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b04",
    email: "an.pham@lutech.vn",
    display_name: "Phạm An",
    status: "disabled",
    role_ids: [ROLE_IDS.viewer],
    two_factor_enabled: false,
    app_scope: { all: true, app_ids: [] },
    role_level: "member",
    teams: [],
    last_login_at: "2026-11-30T10:20:00+07:00",
  },
  {
    id: LEADER_USER_ID,
    email: "quan.do@lutech.vn",
    display_name: "Đỗ Quân",
    status: "active",
    role_ids: [ROLE_IDS.leader],
    two_factor_enabled: true,
    app_scope: { all: false, app_ids: [...APP_IDS] },
    role_level: "leader",
    teams: [],
    last_login_at: "2026-12-13T07:30:00+07:00",
  },
  {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b06",
    email: "mai.vu@lutech.vn",
    display_name: "Vũ Mai",
    status: "active",
    role_ids: [ROLE_IDS.branchAdmin],
    two_factor_enabled: true,
    app_scope: { all: true, app_ids: [] },
    role_level: "branch",
    teams: [],
    last_login_at: "2026-12-11T14:12:00+07:00",
  },
];

export interface MockTeam {
  id: string;
  name: string;
  leader_ids: string[];
  member_ids: string[];
}

export const seedTeams = (): MockTeam[] => [
  {
    id: "7ea30000-0000-4000-8000-000000000001",
    name: "Puzzle",
    leader_ids: [LEADER_USER_ID],
    member_ids: ["7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b02"],
  },
];

const AUDIT_FEATURES = ["users", "security", "connections", "formulas", "export_keys"] as const;

export const seedAudit = (): Schemas["AuditEntry"][] =>
  Array.from({ length: 58 }, (_, index) => {
    const feature = AUDIT_FEATURES[index % AUDIT_FEATURES.length] ?? "users";
    const minute = String(index % 60).padStart(2, "0");
    const day = String(13 - (index % 9)).padStart(2, "0");
    return {
      id: `a0d17000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      actor_id: ME_USER_ID,
      actor_email: index % 11 === 10 ? null : "linh.nguyen@lutech.vn",
      permission: feature === "users" ? "users.update" : `${feature}.manage`,
      action: feature === "users" ? "PUT /api/v1/users/{id}/overrides" : `PUT /api/v1/${feature}`,
      target_id: `7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b0${String((index % 4) + 1)}`,
      before: { grant: [], revoke: ["creatives.merge_split"], note: "old" },
      after: { grant: ["insights.review"], revoke: [], note: "old" },
      created_at: `2026-12-${day}T10:${minute}:00+07:00`,
    };
  });

export const seedApiKeys = (): Schemas["ApiKey"][] => [
  {
    id: "c0ffee00-0000-4000-8000-000000000001",
    name: "Finance cost sync",
    prefix: "aik_7f3a",
    scopes: ["export_cost"],
    last_used_at: "2026-12-13T06:00:00+07:00",
    revoked_at: null,
    created_at: "2026-11-20T09:15:00+07:00",
  },
  {
    id: "c0ffee00-0000-4000-8000-000000000002",
    name: "Legacy BI export",
    prefix: "aik_91bc",
    scopes: ["export_cost"],
    last_used_at: null,
    revoked_at: "2026-12-01T12:00:00+07:00",
    created_at: "2026-10-02T09:15:00+07:00",
  },
];

export const seedSecurity = (): Schemas["SecuritySettings"] => ({
  require_2fa_all: false,
  session_idle_minutes: 720,
  lockout_attempts: 5,
  lockout_minutes: 15,
});
