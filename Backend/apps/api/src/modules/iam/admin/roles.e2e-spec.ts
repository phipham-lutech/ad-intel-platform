import { PERMISSION_KEYS } from "@adintel/shared";

import { createAdminTestApp } from "./testing/admin-test-app";

import type { AdminTestApp } from "./testing/admin-test-app";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const VIEWER = "00000000-0000-4000-8000-000000000003";
const MISSING = "00000000-0000-4000-8000-0000000000ff";

interface RoleBody {
  id: string;
  name: string;
  level: string;
  require_2fa: boolean;
  permissions: string[];
  user_count: number;
}

describe("roles API", () => {
  let t: AdminTestApp;
  let admin: Record<string, string>;
  let viewer: Record<string, string>;

  beforeEach(async () => {
    t = await createAdminTestApp();
    admin = await t.signIn(ADMIN, "admin");
    viewer = await t.signIn(VIEWER, "viewer");
    await t.stepUp(admin);
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("lists roles with their permissions and how many users hold them", async () => {
    const result = await t.send("GET", "/roles", admin);
    expect(result.status).toBe(200);
    const roles = (result.body as { items: RoleBody[] }).items;
    expect(roles.map((role) => [role.name, role.user_count])).toEqual([
      ["System Admin", 0],
      ["Branch Admin", 0],
      ["Leader", 0],
      ["Operator", 0],
      ["Admin", 1],
      ["Viewer", 1],
    ]);
    expect(roles[0]?.permissions).toEqual([...PERMISSION_KEYS]);
    expect(roles[5]?.permissions).toEqual(["overview.view", "campaigns.view", "creatives.view", "insights.view"]);
    expect(roles.every((role) => !role.require_2fa)).toBe(true);
  });

  it("needs users.view to list roles", async () => {
    expect((await t.send("GET", "/roles", viewer)).status).toBe(403);
  });

  it("creates a role with require_2fa and permissions in catalog order", async () => {
    const result = await t.send("POST", "/roles", admin, {
      name: "Analyst",
      level: "member",
      require_2fa: true,
      permissions: ["insights.view", "overview.view", "insights.view"],
    });
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      name: "Analyst",
      level: "member",
      require_2fa: true,
      permissions: ["overview.view", "insights.view"],
      user_count: 0,
    });
    expect(t.audit.entries[0]).toMatchObject({
      action: "POST /api/v1/roles",
      entityType: "roles",
      permission: "roles.create",
      before: null,
      after: { name: "Analyst", level: "member", require_2fa: true, permissions: ["overview.view", "insights.view"] },
    });
  });

  it("derives an ASCII role code from a Vietnamese name and refuses a name already in use", async () => {
    await t.send("POST", "/roles", admin, {
      name: "Quản lý Đối tác",
      level: "member",
      require_2fa: false,
      permissions: [],
    });
    expect(t.admin.roleByCode("quan_ly_doi_tac").name).toBe("Quản lý Đối tác");
    for (const name of ["quản lý đối tác", "Quan ly doi tac", "viewer"]) {
      const result = await t.send("POST", "/roles", admin, {
        name,
        level: "member",
        require_2fa: false,
        permissions: [],
      });
      expect(result).toEqual({ status: 409, body: { code: "ROLE_NAME_TAKEN", params: { field: "name" } } });
    }
  });

  it.each([
    [
      "a permission outside the catalog",
      { name: "X", level: "member", require_2fa: false, permissions: ["a.b"] },
      "permissions.0",
    ],
    ["a blank name", { name: "  ", level: "member", require_2fa: false, permissions: [] }, "name"],
    ["a missing require_2fa", { name: "X", level: "member", permissions: [] }, "require_2fa"],
  ])("rejects %s with 400 VALIDATION_FAILED", async (_label, payload, field) => {
    const result = await t.send("POST", "/roles", admin, payload);
    expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
  });

  it("updates a role and every user holding it feels the change on the next request", async () => {
    expect((await t.send("GET", "/users", viewer)).status).toBe(403);
    const viewerRole = t.admin.roleByCode("viewer").id;
    const result = await t.send("PUT", `/roles/${viewerRole}`, admin, {
      name: "Viewer",
      level: "member",
      require_2fa: true,
      permissions: ["overview.view", "users.view"],
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      require_2fa: true,
      permissions: ["overview.view", "users.view"],
      user_count: 1,
    });
    expect((await t.send("GET", "/users", viewer)).status).toBe(200);
    expect((await t.send("GET", "/permissions", viewer)).status).toBe(200);
    expect(t.audit.entries[0]).toMatchObject({
      entityId: viewerRole,
      before: { require_2fa: false },
      after: { require_2fa: true, permissions: ["overview.view", "users.view"] },
    });
  });

  it("refuses removing roles.update from the role of the caller with 409 SELF_LOCKOUT", async () => {
    const adminRole = t.admin.roleByCode("admin").id;
    const result = await t.send("PUT", `/roles/${adminRole}`, admin, {
      name: "Admin",
      level: "branch",
      require_2fa: false,
      permissions: ["overview.view", "users.view"],
    });
    expect(result).toEqual({ status: 409, body: { code: "SELF_LOCKOUT", params: { permission: "roles.update" } } });
    expect(t.admin.roleByCode("admin")).toBeDefined();
    expect((await t.admin.findRole(adminRole))?.permissions).toContain("roles.update");
  });

  it("allows editing the admin role when the caller keeps roles.update, or has it as an override", async () => {
    const adminRole = t.admin.roleByCode("admin").id;
    const keeps = await t.send("PUT", `/roles/${adminRole}`, admin, {
      name: "Admin",
      level: "branch",
      require_2fa: true,
      permissions: ["users.view", "users.update", "roles.update"],
    });
    expect(keeps.status).toBe(200);
    await t.send("PUT", `/users/${ADMIN}/overrides`, admin, { grant: ["users.update", "roles.update"], revoke: [] });
    const withOverride = await t.send("PUT", `/roles/${adminRole}`, admin, {
      name: "Admin",
      level: "branch",
      require_2fa: true,
      permissions: ["users.view"],
    });
    expect(withOverride.status).toBe(200);
  });

  it("answers 404 ROLE_NOT_FOUND, 400 for a malformed id and 409 when renaming onto another role", async () => {
    const payload = { name: "Viewer", level: "member", require_2fa: false, permissions: [] };
    expect(await t.send("PUT", `/roles/${MISSING}`, admin, payload)).toEqual({
      status: 404,
      body: { code: "ROLE_NOT_FOUND" },
    });
    expect((await t.send("PUT", "/roles/nope", admin, payload)).status).toBe(400);
    const operatorRole = t.admin.roleByCode("operator").id;
    expect((await t.send("PUT", `/roles/${operatorRole}`, admin, payload)).status).toBe(409);
  });
});
