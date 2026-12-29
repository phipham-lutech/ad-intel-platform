import { createAdminTestApp } from "./testing/admin-test-app";

import type { AdminTestApp } from "./testing/admin-test-app";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OTHER_ADMIN = "00000000-0000-4000-8000-000000000002";
const VIEWER = "00000000-0000-4000-8000-000000000003";
const OPERATOR = "00000000-0000-4000-8000-000000000004";
const APP_ONE = "00000000-0000-4000-8000-0000000000a1";
const APP_TWO = "00000000-0000-4000-8000-0000000000a2";
const MISSING = "00000000-0000-4000-8000-0000000000ff";

interface UserBody {
  id: string;
  email: string;
  display_name: string;
  status: string;
  role_ids: string[];
  app_scope: { all: boolean; app_ids: string[] };
}

interface OverridesBody {
  user_id: string;
  grant: string[];
  revoke: string[];
  effective_permissions: string[];
}

describe("users, overrides and App Scope API", () => {
  let t: AdminTestApp;
  let admin: Record<string, string>;
  let viewer: Record<string, string>;

  beforeEach(async () => {
    t = await createAdminTestApp();
    admin = await t.signIn(ADMIN, "admin", { allApps: true });
    await t.signIn(OTHER_ADMIN, "admin");
    viewer = await t.signIn(VIEWER, "viewer");
    await t.signIn(OPERATOR, "operator");
    t.admin.apps.add(APP_ONE);
    t.admin.apps.add(APP_TWO);
    await t.stepUp(admin);
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("overrides", () => {
    it("rejects a save without step-up with 401 STEP_UP_REQUIRED and changes nothing", async () => {
      const fresh = await t.signIn("00000000-0000-4000-8000-000000000009", "admin");
      const result = await t.send("PUT", `/users/${VIEWER}/overrides`, fresh, {
        grant: ["insights.review"],
        revoke: [],
      });
      expect(result).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
      expect((await t.admin.loadOverrides(VIEWER)).grant).toEqual([]);
      expect(t.audit.entries).toHaveLength(0);
    });

    it("saves grants and revokes and returns the effective permissions in catalog order", async () => {
      const result = await t.send("PUT", `/users/${OPERATOR}/overrides`, admin, {
        grant: ["audit.view", "users.view"],
        revoke: ["insights.review"],
      });
      expect(result.status).toBe(200);
      const body = result.body as OverridesBody;
      expect(body).toMatchObject({
        user_id: OPERATOR,
        grant: ["users.view", "audit.view"],
        revoke: ["insights.review"],
      });
      expect(body.effective_permissions).toEqual(expect.arrayContaining(["users.view", "audit.view"]));
      expect(body.effective_permissions).not.toContain("insights.review");
      expect(await t.send("GET", `/users/${OPERATOR}/overrides`, admin)).toEqual({ status: 200, body });
    });

    it("applies a saved grant and revoke to the target user on the next request", async () => {
      expect((await t.send("GET", "/users", viewer)).status).toBe(403);
      await t.send("PUT", `/users/${VIEWER}/overrides`, admin, { grant: ["users.view"], revoke: [] });
      expect((await t.send("GET", "/users", viewer)).status).toBe(200);
      await t.send("PUT", `/users/${VIEWER}/overrides`, admin, { grant: [], revoke: ["campaigns.view"] });
      expect((await t.send("GET", "/users", viewer)).status).toBe(403);
      expect((await t.send("GET", "/permissions", viewer)).status).toBe(403);
    });

    it("answers 403 to a caller without users.update even after step-up", async () => {
      await t.stepUp(viewer);
      const result = await t.send("PUT", `/users/${OPERATOR}/overrides`, viewer, { grant: [], revoke: [] });
      expect(result.status).toBe(403);
    });

    it("records who changed what, before and after", async () => {
      await t.send("PUT", `/users/${VIEWER}/overrides`, admin, { grant: ["users.view"], revoke: [] });
      await t.send("PUT", `/users/${VIEWER}/overrides`, admin, { grant: [], revoke: ["campaigns.view"] });
      expect(t.audit.entries).toHaveLength(2);
      expect(t.audit.entries[1]).toMatchObject({
        actorUserId: ADMIN,
        action: "PUT /api/v1/users/{id}/overrides",
        entityType: "users",
        entityId: VIEWER,
        permission: "users.update",
        before: { grant: ["users.view"], revoke: [] },
        after: { grant: [], revoke: ["campaigns.view"] },
      });
    });

    it.each([
      ["a key outside the catalog", { grant: ["campaigns.delete"], revoke: [] }, "grant.0"],
      ["the same key granted and revoked", { grant: ["users.view"], revoke: ["users.view"] }, "revoke"],
      ["a missing list", { grant: [] }, "revoke"],
    ])("rejects %s with 400 VALIDATION_FAILED", async (_label, payload, field) => {
      const result = await t.send("PUT", `/users/${VIEWER}/overrides`, admin, payload);
      expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
    });

    it("answers 404 USER_NOT_FOUND for an unknown user and 400 for a malformed id", async () => {
      expect(await t.send("PUT", `/users/${MISSING}/overrides`, admin, { grant: [], revoke: [] })).toEqual({
        status: 404,
        body: { code: "USER_NOT_FOUND" },
      });
      expect((await t.send("GET", "/users/not-a-uuid/overrides", admin)).body).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "id" },
      });
    });
  });

  describe("self lockout", () => {
    it("refuses an admin revoking users.update from themselves with 409 SELF_LOCKOUT", async () => {
      const result = await t.send("PUT", `/users/${ADMIN}/overrides`, admin, { grant: [], revoke: ["users.update"] });
      expect(result).toEqual({ status: 409, body: { code: "SELF_LOCKOUT", params: { permission: "users.update" } } });
      expect((await t.admin.loadOverrides(ADMIN)).revoke).toEqual([]);
      expect(t.audit.entries).toHaveLength(0);
    });

    it("lets an admin change other permissions of themselves", async () => {
      const result = await t.send("PUT", `/users/${ADMIN}/overrides`, admin, {
        grant: [],
        revoke: ["insights.review"],
      });
      expect(result.status).toBe(200);
    });

    it("lets an admin revoke users.update from another admin", async () => {
      const result = await t.send("PUT", `/users/${OTHER_ADMIN}/overrides`, admin, {
        grant: [],
        revoke: ["users.update"],
      });
      expect(result.status).toBe(200);
    });

    it("refuses moving themselves to a role without users.update, and disabling themselves", async () => {
      const viewerRole = t.admin.roleByCode("viewer").id;
      const demote = await t.send("PATCH", `/users/${ADMIN}`, admin, { role_ids: [viewerRole] });
      expect(demote).toEqual({ status: 409, body: { code: "SELF_LOCKOUT", params: { permission: "users.update" } } });
      const disable = await t.send("PATCH", `/users/${ADMIN}`, admin, { status: "disabled" });
      expect(disable.status).toBe(409);
    });

    it("allows a role of the same level when an override keeps users.update, never a lower level", async () => {
      await t.send("PUT", `/users/${ADMIN}/overrides`, admin, { grant: ["users.update", "users.view"], revoke: [] });
      const lower = await t.send("PATCH", `/users/${ADMIN}`, admin, { role_ids: [t.admin.roleByCode("viewer").id] });
      expect(lower.body).toMatchObject({ code: "SELF_LOCKOUT" });
      const role = await t.admin.createRole({
        code: "branch_reader",
        name: "Branch reader",
        level: "branch",
        require2fa: false,
        permissions: ["overview.view"],
      });
      if (role === "conflict") throw new Error("role code taken");
      expect((await t.send("PATCH", `/users/${ADMIN}`, admin, { role_ids: [role.id] })).status).toBe(200);
    });
  });

  describe("create, list and update", () => {
    it("creates a user, hides the password and records the change without it", async () => {
      const viewerRole = t.admin.roleByCode("viewer").id;
      const result = await t.send("POST", "/users", admin, {
        email: "New.Person@Lutech.vn",
        display_name: "New Person",
        role_ids: [viewerRole],
        initial_password: "a long enough password",
      });
      expect(result.status).toBe(201);
      const body = result.body as UserBody;
      expect(body).toMatchObject({
        email: "new.person@lutech.vn",
        display_name: "New Person",
        status: "active",
        role_ids: [viewerRole],
        app_scope: { all: false, app_ids: [] },
      });
      const stored = t.admin.users.get(body.id);
      expect(stored?.passwordHash).toMatch(/^scrypt\$/);
      expect(JSON.stringify(result.body)).not.toContain("a long enough password");
      expect(JSON.stringify(t.audit.entries)).not.toContain("a long enough password");
      expect(t.audit.entries[0]).toMatchObject({ action: "POST /api/v1/users", entityId: body.id, before: null });
    });

    it("rejects a duplicate email with 409 EMAIL_TAKEN", async () => {
      const result = await t.send("POST", "/users", admin, {
        email: `${VIEWER}@lutech.vn`,
        display_name: "Dup",
        role_ids: [t.admin.roleByCode("viewer").id],
        initial_password: "a long enough password",
      });
      expect(result).toEqual({ status: 409, body: { code: "EMAIL_TAKEN", params: { field: "email" } } });
    });

    it.each([
      ["a short password", { initial_password: "short" }, "initial_password"],
      ["two roles", { role_ids: ["a", "b"] }, "role_ids"],
      ["an unknown role", { role_ids: [MISSING] }, "role_ids"],
      ["a bad email", { email: "not-an-email" }, "email"],
    ])("rejects %s with 400 VALIDATION_FAILED", async (_label, change, field) => {
      const result = await t.send("POST", "/users", admin, {
        email: "x@lutech.vn",
        display_name: "X",
        role_ids: [t.admin.roleByCode("viewer").id],
        initial_password: "a long enough password",
        ...change,
      });
      expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
    });

    it("lists users by email with a cursor, filters by search and reports a locked account", async () => {
      const locked = t.admin.users.get(OPERATOR);
      if (locked === undefined) throw new Error("operator missing");
      locked.lockedUntil = new Date(Date.now() + 60_000);
      const first = await t.send("GET", "/users?limit=2", admin);
      const page = first.body as { items: UserBody[]; next_cursor: string | null };
      expect(page.items.map((user) => user.email)).toEqual([`${ADMIN}@lutech.vn`, `${OTHER_ADMIN}@lutech.vn`]);
      expect(page.next_cursor).not.toBeNull();
      const second = await t.send("GET", `/users?limit=2&cursor=${page.next_cursor ?? ""}`, admin);
      const rest = second.body as { items: UserBody[]; next_cursor: string | null };
      expect(rest.items.map((user) => [user.email, user.status])).toEqual([
        [`${VIEWER}@lutech.vn`, "active"],
        [`${OPERATOR}@lutech.vn`, "locked"],
      ]);
      expect(rest.next_cursor).toBeNull();
      const found = await t.send("GET", "/users?q=0004", admin);
      expect((found.body as { items: UserBody[] }).items.map((user) => user.id)).toEqual([OPERATOR]);
      expect((await t.send("GET", "/users?limit=0", admin)).status).toBe(400);
      expect((await t.send("GET", "/users?cursor=%25%25", admin)).status).toBe(400);
    });

    it("needs users.view to list", async () => {
      expect((await t.send("GET", "/users", viewer)).status).toBe(403);
    });

    it("updates name and role, and a disabled user is signed out on the next request", async () => {
      const operatorRole = t.admin.roleByCode("operator").id;
      const result = await t.send("PATCH", `/users/${VIEWER}`, admin, {
        display_name: "Renamed",
        role_ids: [operatorRole],
      });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ display_name: "Renamed", role_ids: [operatorRole] });
      expect(t.audit.entries[0]).toMatchObject({
        entityId: VIEWER,
        before: { role_id: t.admin.roleByCode("viewer").id },
        after: { role_id: operatorRole, display_name: "Renamed" },
      });

      expect((await t.send("GET", "/permissions", viewer)).status).toBe(403);
      await t.send("PATCH", `/users/${VIEWER}`, admin, { status: "disabled" });
      expect((await t.send("GET", "/permissions", viewer)).status).toBe(401);
    });

    it("rejects an empty update, an unknown role and an unknown user", async () => {
      expect((await t.send("PATCH", `/users/${VIEWER}`, admin, {})).status).toBe(400);
      expect((await t.send("PATCH", `/users/${VIEWER}`, admin, { role_ids: [MISSING] })).body).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "role_ids" },
      });
      expect((await t.send("PATCH", `/users/${MISSING}`, admin, { display_name: "x" })).status).toBe(404);
      expect((await t.send("PATCH", `/users/${VIEWER}`, admin, { status: "locked" })).status).toBe(400);
    });
  });

  describe("App Scope", () => {
    it("assigns Apps and returns the scope; all=true clears the list", async () => {
      const set = await t.send("PUT", `/users/${VIEWER}/app-scope`, admin, {
        all: false,
        app_ids: [APP_TWO, APP_ONE, APP_ONE],
      });
      expect(set).toEqual({ status: 200, body: { user_id: VIEWER, all: false, app_ids: [APP_ONE, APP_TWO] } });
      expect(t.audit.entries[0]).toMatchObject({
        before: { all: false, app_ids: [] },
        after: { all: false, app_ids: [APP_ONE, APP_TWO] },
      });
      const all = await t.send("PUT", `/users/${VIEWER}/app-scope`, admin, { all: true, app_ids: [APP_ONE] });
      expect(all.body).toEqual({ user_id: VIEWER, all: true, app_ids: [] });
      expect(t.admin.users.get(VIEWER)).toBeDefined();
    });

    it("rejects an App that does not exist and a missing user", async () => {
      const unknownApp = await t.send("PUT", `/users/${VIEWER}/app-scope`, admin, { all: false, app_ids: [MISSING] });
      expect(unknownApp).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "app_ids" } } });
      const unknownUser = await t.send("PUT", `/users/${MISSING}/app-scope`, admin, { all: true, app_ids: [] });
      expect(unknownUser.status).toBe(404);
    });
  });
});
