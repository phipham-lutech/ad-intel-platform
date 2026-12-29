import { PERMISSION_KEYS } from "@adintel/shared";

import { createAdminTestApp } from "./testing/admin-test-app";

import type { AdminTestApp } from "./testing/admin-test-app";

const ROOT = "00000000-0000-4000-8000-000000000001";
const SECOND_ROOT = "00000000-0000-4000-8000-000000000002";
const MANAGER = "00000000-0000-4000-8000-000000000003";
const VIEWER = "00000000-0000-4000-8000-000000000004";
const ADMIN = "00000000-0000-4000-8000-000000000005";
const APP_ONE = "00000000-0000-4000-8000-0000000000a1";
const APP_TWO = "00000000-0000-4000-8000-0000000000a2";
const IAM_KEYS = [
  "users.view",
  "users.create",
  "users.update",
  "users.delete",
  "roles.view",
  "roles.create",
  "roles.update",
  "roles.delete",
];

type Headers = Record<string, string>;

const denied = (...permissions: string[]) => ({
  status: 403,
  body: { code: "PERMISSION_NOT_DELEGABLE", params: { permissions } },
});

// ADR 0018 and 0019: a System Admin is limited by nothing but the last-one rule; everybody else hands out only what
// they hold.
describe("System Admin and delegation rules", () => {
  let t: AdminTestApp;
  let root: Headers;
  let manager: Headers;

  const roleId = (code: string): string => t.admin.roleByCode(code).id;
  const newUser = (extra: Record<string, unknown> = {}) => ({
    email: "new@lutech.vn",
    display_name: "New",
    role_ids: [roleId("viewer")],
    initial_password: "a long enough password",
    ...extra,
  });

  beforeEach(async () => {
    t = await createAdminTestApp();
    // The System Admin role stores no permissions: its level alone has to carry every one.
    root = await t.signIn(ROOT, "system_admin");
    // Reaches everybody, but holds only what a Viewer has and user and role management.
    await t.admin.createRole({
      code: "manager",
      name: "Manager",
      level: "branch",
      require2fa: false,
      permissions: ["overview.view", "campaigns.view", "creatives.view", "insights.view", ...IAM_KEYS],
    });
    manager = await t.signIn(MANAGER, "manager", { appIds: [APP_ONE] });
    await t.signIn(VIEWER, "viewer");
    await t.signIn(ADMIN, "admin");
    t.admin.apps.add(APP_ONE);
    t.admin.apps.add(APP_TWO);
    await t.stepUp(root);
    await t.stepUp(manager);
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("System Admin", () => {
    it("passes every guard and shows as holding the whole catalog and every App", async () => {
      expect((await t.send("GET", "/users", root)).status).toBe(200);
      expect((await t.send("GET", "/roles", root)).status).toBe(200);
      const own = await t.send("GET", `/users/${ROOT}/overrides`, root);
      expect((own.body as { effective_permissions: string[] }).effective_permissions).toEqual([...PERMISSION_KEYS]);
      const listed = await t.send("GET", "/users?q=0001", root);
      expect(listed.body).toMatchObject({ items: [{ id: ROOT, role_level: "system", app_scope: { all: true } }] });
    });

    it("keeps every permission after its own overrides revoke some", async () => {
      const saved = await t.send("PUT", `/users/${ROOT}/overrides`, root, { grant: [], revoke: ["overview.view"] });
      expect(saved.status).toBe(200);
      expect((await t.send("GET", "/users", root)).status).toBe(200);
    });

    it("may make another one, whom only a System Admin may then touch", async () => {
      const raised = await t.send("PATCH", `/users/${ADMIN}`, root, { role_ids: [roleId("system_admin")] });
      expect(raised).toMatchObject({ status: 200, body: { role_level: "system" } });
      expect(t.audit.entries.at(-1)).toMatchObject({
        permission: "users.update",
        before: { role_level: "branch" },
        after: { role_level: "system" },
      });
      const attempts = [
        await t.send("PATCH", `/users/${ADMIN}`, manager, { display_name: "x" }),
        await t.send("PATCH", `/users/${ADMIN}`, manager, { status: "disabled" }),
        await t.send("PATCH", `/users/${ADMIN}`, manager, { role_ids: [roleId("viewer")] }),
        await t.send("PUT", `/users/${ADMIN}/overrides`, manager, { grant: [], revoke: [] }),
        await t.send("PUT", `/users/${ADMIN}/app-scope`, manager, { all: false, app_ids: [] }),
        await t.send("DELETE", `/users/${ADMIN}`, manager),
      ];
      for (const attempt of attempts) expect(attempt).toEqual({ status: 403, body: { code: "SYSTEM_ADMIN_REQUIRED" } });
    });

    it("is out of reach for a Branch Admin who holds the whole catalog", async () => {
      const admin = await t.signIn(ADMIN, "admin", { allApps: true });
      await t.stepUp(admin);
      const refused = { status: 403, body: { code: "SYSTEM_ADMIN_REQUIRED" } };
      const role = { role_ids: [roleId("system_admin")] };
      expect(await t.send("PATCH", `/users/${VIEWER}`, admin, role)).toEqual(refused);
      expect(await t.send("PATCH", `/users/${ADMIN}`, admin, role)).toEqual(refused);
      expect(await t.send("POST", "/users", admin, newUser(role))).toEqual(refused);
      const body = { name: "System Admin", level: "system", require_2fa: true, permissions: PERMISSION_KEYS };
      expect(await t.send("PUT", `/roles/${roleId("system_admin")}`, admin, body)).toEqual(refused);
    });

    it("changes nothing of its own role but the 2FA rule", async () => {
      const path = `/roles/${roleId("system_admin")}`;
      const body = { name: "System Admin", level: "system", require_2fa: true, permissions: [...PERMISSION_KEYS] };
      expect(await t.send("PUT", path, root, body)).toMatchObject({
        status: 200,
        body: { require_2fa: true, permissions: [...PERMISSION_KEYS] },
      });
      for (const change of [{ name: "Root" }, { level: "branch" }, { permissions: ["overview.view"] }]) {
        expect((await t.send("PUT", path, root, { ...body, ...change })).body).toEqual({ code: "ROLE_IS_SYSTEM" });
      }
      expect((await t.send("DELETE", path, root)).body).toEqual({ code: "ROLE_IS_SYSTEM" });
    });

    it("is the only role of its level", async () => {
      const body = { name: "Second", level: "system", require_2fa: false, permissions: [] };
      const invalid = { status: 400, body: { code: "VALIDATION_FAILED", params: { field: "level" } } };
      expect(await t.send("POST", "/roles", root, body)).toEqual(invalid);
      expect(await t.send("PUT", `/roles/${roleId("manager")}`, root, { ...body, name: "Manager" })).toEqual(invalid);
    });

    it("cannot leave the role, disable or delete itself", async () => {
      await t.signIn(SECOND_ROOT, "system_admin");
      const leave = await t.send("PATCH", `/users/${ROOT}`, root, { role_ids: [roleId("admin")] });
      expect(leave.body).toMatchObject({ code: "SELF_LOCKOUT" });
      expect((await t.send("PATCH", `/users/${ROOT}`, root, { status: "disabled" })).status).toBe(409);
      expect(await t.send("DELETE", `/users/${ROOT}`, root)).toEqual({
        status: 409,
        body: { code: "SELF_LOCKOUT", params: { permission: "users.delete" } },
      });
    });

    it("may move another System Admin to a role that then applies", async () => {
      const second = await t.signIn(SECOND_ROOT, "system_admin");
      expect((await t.send("GET", "/users", second)).status).toBe(200);
      const moved = await t.send("PATCH", `/users/${SECOND_ROOT}`, root, { role_ids: [roleId("viewer")] });
      expect(moved.status).toBe(200);
      expect((await t.send("GET", "/users", second)).status).toBe(403);
    });
  });

  describe("handing out permissions", () => {
    it("refuses a grant of something the caller does not hold, and names it", async () => {
      const result = await t.send("PUT", `/users/${VIEWER}/overrides`, manager, {
        grant: ["users.view", "security.manage", "formulas.manage"],
        revoke: [],
      });
      expect(result).toEqual(denied("formulas.manage", "security.manage"));
      expect((await t.admin.loadOverrides(VIEWER)).grant).toEqual([]);
      expect(t.audit.entries).toHaveLength(0);
    });

    it("refuses the same through a role: assigning a stronger one, creating one, or widening one", async () => {
      const promote = await t.send("PATCH", `/users/${VIEWER}`, manager, { role_ids: [roleId("admin")] });
      expect(promote.body).toMatchObject({ code: "PERMISSION_NOT_DELEGABLE" });
      const self = await t.send("PATCH", `/users/${MANAGER}`, manager, { role_ids: [roleId("admin")] });
      expect(self.body).toMatchObject({ code: "PERMISSION_NOT_DELEGABLE" });
      const role = { name: "Strong", level: "member", require_2fa: false, permissions: ["security.manage"] };
      expect(await t.send("POST", "/roles", manager, role)).toEqual(denied("security.manage"));
      expect(
        await t.send("PUT", `/roles/${roleId("viewer")}`, manager, {
          name: "Viewer",
          level: "member",
          require_2fa: false,
          permissions: ["overview.view", "security.manage"],
        }),
      ).toEqual(denied("security.manage"));
    });

    it("refuses lifting a revoke when the caller does not hold what comes back", async () => {
      await t.send("PUT", `/users/${ADMIN}/overrides`, root, { grant: [], revoke: ["security.manage"] });
      const lift = await t.send("PUT", `/users/${ADMIN}/overrides`, manager, { grant: [], revoke: [] });
      expect(lift).toEqual(denied("security.manage"));
    });

    it("lets a caller narrow someone who holds more than they do", async () => {
      const result = await t.send("PUT", `/users/${ADMIN}/overrides`, manager, {
        grant: [],
        revoke: ["security.manage"],
      });
      expect(result.status).toBe(200);
    });

    it("hands out only Apps the caller can see", async () => {
      const path = `/users/${VIEWER}/app-scope`;
      const refused = { status: 403, body: { code: "APP_SCOPE_NOT_DELEGABLE" } };
      expect(await t.send("PUT", path, manager, { all: true, app_ids: [] })).toEqual(refused);
      expect(await t.send("PUT", path, manager, { all: false, app_ids: [APP_ONE, APP_TWO] })).toEqual(refused);
      expect((await t.send("PUT", path, manager, { all: false, app_ids: [APP_ONE] })).status).toBe(200);
      expect((await t.send("PUT", path, root, { all: false, app_ids: [APP_ONE, APP_TWO] })).status).toBe(200);
      // APP_TWO was already there, so keeping it widens nothing.
      expect((await t.send("PUT", path, manager, { all: false, app_ids: [APP_TWO] })).status).toBe(200);
    });
  });

  describe("creating a user", () => {
    it("stores the overrides chosen in the form together with the user", async () => {
      const overrides = { grant: ["users.view"], revoke: ["creatives.view"] };
      const created = await t.send("POST", "/users", manager, newUser({ overrides }));
      expect(created.status).toBe(201);
      const id = (created.body as { id: string }).id;
      const stored = await t.send("GET", `/users/${id}/overrides`, manager);
      expect(stored.body).toMatchObject({
        ...overrides,
        effective_permissions: ["overview.view", "campaigns.view", "insights.view", "users.view"],
      });
      expect(t.audit.entries[0]).toMatchObject({ permission: "users.create", after: overrides });
    });

    it("applies the delegation rule to the role and the overrides", async () => {
      const strongRole = await t.send("POST", "/users", manager, newUser({ role_ids: [roleId("admin")] }));
      expect(strongRole.body).toMatchObject({ code: "PERMISSION_NOT_DELEGABLE" });
      const overrides = { grant: ["security.manage"], revoke: [] };
      expect(await t.send("POST", "/users", manager, newUser({ overrides }))).toEqual(denied("security.manage"));
      expect([...t.admin.users.values()].some((user) => user.email === "new@lutech.vn")).toBe(false);
    });
  });

  it("keeps the overrides of a user whose role changes", async () => {
    const overrides = { grant: ["audit.view"], revoke: ["creatives.view"] };
    await t.send("PUT", `/users/${VIEWER}/overrides`, root, overrides);
    await t.send("PATCH", `/users/${VIEWER}`, root, { role_ids: [roleId("operator")] });
    const after = await t.send("GET", `/users/${VIEWER}/overrides`, root);
    expect(after.body).toMatchObject(overrides);
    const effective = (after.body as { effective_permissions: string[] }).effective_permissions;
    expect(effective).toEqual(expect.arrayContaining(["audit.view", "insights.review"]));
    expect(effective).not.toContain("creatives.view");
  });

  describe("deleting", () => {
    it("signs a deleted user out, hides them, frees the email and records what they had", async () => {
      const viewer = await t.signIn(VIEWER, "viewer");
      expect((await t.send("GET", "/auth/me", viewer)).status).toBe(200);
      expect(await t.send("DELETE", `/users/${VIEWER}`, manager)).toEqual({ status: 204, body: null });
      expect((await t.send("GET", "/auth/me", viewer)).status).toBe(401);
      expect((await t.send("GET", `/users/${VIEWER}/overrides`, manager)).status).toBe(404);
      expect((await t.send("DELETE", `/users/${VIEWER}`, manager)).status).toBe(404);
      expect(t.audit.entries[0]).toMatchObject({
        permission: "users.delete",
        entityId: VIEWER,
        before: { email: `${VIEWER}@lutech.vn`, role_id: roleId("viewer") },
        after: null,
      });
      const again = await t.send("POST", "/users", manager, newUser({ email: `${VIEWER}@lutech.vn` }));
      expect(again.status).toBe(201);
    });

    it("needs the delete permission itself, not just update", async () => {
      const editor = await t.signIn("00000000-0000-4000-8000-000000000009", "manager", {
        revokes: ["users.delete", "roles.delete"],
      });
      await t.stepUp(editor);
      for (const [path, permission] of [
        [`/users/${VIEWER}`, "users.delete"],
        [`/roles/${roleId("viewer")}`, "roles.delete"],
      ] as const) {
        expect(await t.send("DELETE", path, editor)).toEqual({
          status: 403,
          body: { code: "PERMISSION_DENIED", params: { permissions: [permission] } },
        });
      }
    });

    it("deletes a role nobody holds; refuses a system role and one in use", async () => {
      expect(await t.send("DELETE", `/roles/${roleId("operator")}`, root)).toEqual({
        status: 409,
        body: { code: "ROLE_IS_SYSTEM" },
      });
      const body = { name: "Temp", level: "member", require_2fa: false, permissions: ["overview.view"] };
      const id = ((await t.send("POST", "/roles", root, body)).body as { id: string }).id;
      await t.send("PATCH", `/users/${VIEWER}`, root, { role_ids: [id] });
      expect(await t.send("DELETE", `/roles/${id}`, root)).toEqual({
        status: 409,
        body: { code: "ROLE_IN_USE", params: { user_count: 1 } },
      });
      await t.send("PATCH", `/users/${VIEWER}`, root, { role_ids: [roleId("viewer")] });
      expect((await t.send("DELETE", `/roles/${id}`, root)).status).toBe(204);
      expect((await t.send("DELETE", `/roles/${id}`, root)).status).toBe(404);
      expect(t.audit.entries.at(-1)).toMatchObject({ permission: "roles.delete", entityType: "roles", entityId: id });
    });
  });
});
