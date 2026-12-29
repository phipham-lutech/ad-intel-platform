import {
  PERMISSION_CATALOG,
  PERMISSION_KEYS,
  PERMISSIONS,
  SENSITIVE_PERMISSIONS,
  isPermissionKey,
  permissionKey,
} from "./catalog";

const SPEC_SECTION_11: Record<string, string[]> = {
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
};

const DATABASE_PERMISSION_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

describe("permission catalog", () => {
  it("declares exactly the features and actions of spec section 11", () => {
    expect(
      Object.fromEntries(Object.entries(PERMISSION_CATALOG).map(([feature, actions]) => [feature, [...actions]])),
    ).toEqual(SPEC_SECTION_11);
  });

  it("lists every feature.action key once, in catalog order", () => {
    const expected = Object.entries(SPEC_SECTION_11).flatMap(([feature, actions]) =>
      actions.map((action) => `${feature}.${action}`),
    );
    expect([...PERMISSION_KEYS]).toEqual(expected);
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length);
    expect(PERMISSION_KEYS).toHaveLength(31);
  });

  it("only produces keys the database permission constraint accepts", () => {
    for (const key of PERMISSION_KEYS) expect(key).toMatch(DATABASE_PERMISSION_PATTERN);
  });

  it("describes every key with its feature, action and sensitivity", () => {
    expect(PERMISSIONS).toHaveLength(PERMISSION_KEYS.length);
    expect(PERMISSIONS.find((entry) => entry.key === "creatives.merge_split")).toEqual({
      key: "creatives.merge_split",
      feature: "creatives",
      action: "merge_split",
      sensitive: false,
    });
    expect(PERMISSIONS.find((entry) => entry.key === "users.delete")).toMatchObject({ sensitive: true });
  });

  it("marks the step-up areas of FR-IAM-03 and contract v1 as sensitive", () => {
    expect([...SENSITIVE_PERMISSIONS].sort()).toEqual([
      "connections.manage",
      "export_keys.manage",
      "formulas.manage",
      "fx.override",
      "roles.create",
      "roles.delete",
      "roles.update",
      "security.manage",
      "teams.manage",
      "users.create",
      "users.delete",
      "users.update",
    ]);
  });

  it("recognises only catalog keys", () => {
    expect(isPermissionKey("connections.manage")).toBe(true);
    expect(isPermissionKey("connections.delete")).toBe(false);
    expect(isPermissionKey("connections")).toBe(false);
    expect(isPermissionKey(42)).toBe(false);
    expect(isPermissionKey("toString")).toBe(false);
  });

  it("builds a key from a feature and one of its actions", () => {
    expect(permissionKey("fx", "override")).toBe("fx.override");
  });
});
