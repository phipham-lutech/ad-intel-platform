import { PERMISSION_KEYS } from "./catalog";
import { DEFAULT_ROLES, defaultRolePermissions } from "./default-roles";

describe("default roles", () => {
  it("defines viewer, operator and admin", () => {
    expect(DEFAULT_ROLES.map((role) => role.code)).toEqual(["viewer", "operator", "admin"]);
  });

  it("gives viewer read access to dashboard, Campaign, Creative and Insight only", () => {
    expect(defaultRolePermissions("viewer")).toEqual([
      "overview.view",
      "campaigns.view",
      "creatives.view",
      "insights.view",
    ]);
  });

  it("gives operator the viewer set plus the operator actions of spec section 5", () => {
    const operator = defaultRolePermissions("operator");
    for (const key of defaultRolePermissions("viewer")) expect(operator).toContain(key);
    expect(operator).toEqual(
      expect.arrayContaining([
        "insights.review",
        "creatives.merge_split",
        "creatives.edit_attributes",
        "data_health.view",
        "data_health.release_hold",
        "data_health.run_backfill",
        "campaigns.request_recommendation",
        "creatives.request_recommendation",
      ]),
    );
    for (const key of [
      "connections.manage",
      "formulas.manage",
      "fx.override",
      "users.update",
      "roles.update",
      "security.manage",
    ]) {
      expect(operator).not.toContain(key);
    }
  });

  it("gives admin every permission of the catalog", () => {
    expect(defaultRolePermissions("admin")).toEqual([...PERMISSION_KEYS]);
  });

  it("lists permissions in catalog order without duplicates", () => {
    for (const role of DEFAULT_ROLES) {
      const keys = [...role.permissions];
      expect(keys).toEqual(PERMISSION_KEYS.filter((key) => keys.includes(key)));
    }
  });

  it("throws for a role that is not a default role", () => {
    expect(() => defaultRolePermissions("analyst")).toThrow(/analyst/);
  });
});
