import { PERMISSION_KEYS } from "./catalog";
import { DEFAULT_ROLES, defaultRolePermissions } from "./default-roles";

describe("default roles", () => {
  it("defines the four Roles with their level", () => {
    expect(DEFAULT_ROLES.map((role) => [role.code, role.level])).toEqual([
      ["system_admin", "system"],
      ["branch_admin", "branch"],
      ["leader", "leader"],
      ["operator", "member"],
    ]);
  });

  it("stores no permissions for System Admin, whose level gives the whole catalog", () => {
    expect(defaultRolePermissions("system_admin")).toEqual([]);
  });

  it("gives Branch Admin everything except Data Health, audit, API keys and security", () => {
    const branch = defaultRolePermissions("branch_admin");
    expect(PERMISSION_KEYS.filter((key) => !branch.includes(key))).toEqual([
      "data_health.view",
      "data_health.release_hold",
      "data_health.run_backfill",
      "security.manage",
      "audit.view",
      "export_keys.manage",
    ]);
  });

  it("gives Leader the Operator set plus what managing a Team needs", () => {
    const operator = defaultRolePermissions("operator");
    expect(defaultRolePermissions("leader").filter((key) => !operator.includes(key))).toEqual([
      "users.view",
      "users.update",
      "teams.view",
    ]);
  });

  it("gives Operator the daily work and nothing administrative", () => {
    expect(defaultRolePermissions("operator")).toEqual([
      "overview.view",
      "campaigns.view",
      "campaigns.request_recommendation",
      "creatives.view",
      "creatives.edit_attributes",
      "creatives.merge_split",
      "creatives.request_recommendation",
      "insights.view",
      "insights.review",
    ]);
  });

  // A Role can only be assigned by someone who holds everything in it.
  it("lets each level delegate the Roles below it", () => {
    const [, branch, leader, operator] = DEFAULT_ROLES.map((role) => role.permissions);
    expect(branch).toEqual(expect.arrayContaining([...(leader ?? [])]));
    expect(leader).toEqual(expect.arrayContaining([...(operator ?? [])]));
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
