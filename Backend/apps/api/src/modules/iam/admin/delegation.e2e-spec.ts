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

// ADR 0018: a Super Admin is limited by nothing but the last-one rule; everybody else hands out only what they hold.
describe("Super Admin and delegation rules", () => {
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
    // A Super Admin with an empty-handed role: the flag alone has to carry every permission.
    root = await t.signIn(ROOT, "viewer", { superAdmin: true });
    // Holds user and role management on top of Viewer, and nothing else.
    manager = await t.signIn(MANAGER, "viewer", { grants: IAM_KEYS, appIds: [APP_ONE] });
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

  describe("Super Admin", () => {
    it("passes every guard and shows as holding the whole catalog, whatever the role says", async () => {
      expect((await t.send("GET", "/users", root)).status).toBe(200);
      expect((await t.send("GET", "/roles", root)).status).toBe(200);
      const own = await t.send("GET", `/users/${ROOT}/overrides`, root);
      expect((own.body as { effective_permissions: string[] }).effective_permissions).toEqual([...PERMISSION_KEYS]);
    });

    it("keeps every permission after its own overrides revoke some", async () => {
      const saved = await t.send("PUT", `/users/${ROOT}/overrides`, root, { grant: [], revoke: ["overview.view"] });
      expect(saved.status).toBe(200);
      expect((await t.send("GET", "/users", root)).status).toBe(200);
    });

    it("may grant the flag, and only another Super Admin may touch the holder", async () => {
      const raised = await t.send("PATCH", `/users/${ADMIN}`, root, { is_super_admin: true });
      expect(raised).toMatchObject({ status: 200, body: { is_super_admin: true } });
      expect(t.audit.entries.at(-1)).toMatchObject({
        permission: "users.update",
        before: { is_super_admin: false },
        after: { is_super_admin: true },
      });
      const attempts = [
        await t.send("PATCH", `/users/${ADMIN}`, manager, { display_name: "x" }),
        await t.send("PATCH", `/users/${ADMIN}`, manager, { status: "disabled" }),
        await t.send("PUT", `/users/${ADMIN}/overrides`, manager, { grant: [], revoke: [] }),
        await t.send("PUT", `/users/${ADMIN}/app-scope`, manager, { all: false, app_ids: [] }),
        await t.send("DELETE", `/users/${ADMIN}`, manager),
      ];
      for (const attempt of attempts) expect(attempt).toEqual({ status: 403, body: { code: "SUPER_ADMIN_REQUIRED" } });
    });

    it("refuses anybody else who tries to set the flag, on others or on themselves", async () => {
      for (const id of [VIEWER, MANAGER]) {
        const result = await t.send("PATCH", `/users/${id}`, manager, { is_super_admin: true });
        expect(result).toEqual({ status: 403, body: { code: "SUPER_ADMIN_REQUIRED" } });
      }
    });

    it("cannot drop its own flag, disable or delete itself", async () => {
      await t.send("PATCH", `/users/${ADMIN}`, root, { is_super_admin: true });
      expect((await t.send("PATCH", `/users/${ROOT}`, root, { is_super_admin: false })).status).toBe(409);
      expect((await t.send("PATCH", `/users/${ROOT}`, root, { status: "disabled" })).status).toBe(409);
      expect(await t.send("DELETE", `/users/${ROOT}`, root)).toEqual({
        status: 409,
        body: { code: "SELF_LOCKOUT", params: { permission: "users.delete" } },
      });
    });

    it("may take the flag from another Super Admin, whose role then applies again", async () => {
      const second = await t.signIn(SECOND_ROOT, "viewer", { superAdmin: true });
      expect((await t.send("GET", "/users", second)).status).toBe(200);
      expect((await t.send("PATCH", `/users/${SECOND_ROOT}`, root, { is_super_admin: false })).status).toBe(200);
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
      const role = { name: "Strong", require_2fa: false, permissions: ["security.manage"] };
      expect(await t.send("POST", "/roles", manager, role)).toEqual(denied("security.manage"));
      expect(
        await t.send("PUT", `/roles/${roleId("viewer")}`, manager, {
          name: "Viewer",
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
      const editor = await t.signIn("00000000-0000-4000-8000-000000000009", "viewer", {
        grants: ["users.view", "users.update", "roles.view", "roles.update"],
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
      expect(await t.send("DELETE", `/roles/${roleId("viewer")}`, root)).toEqual({
        status: 409,
        body: { code: "ROLE_IS_SYSTEM" },
      });
      const body = { name: "Temp", require_2fa: false, permissions: ["overview.view"] };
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
