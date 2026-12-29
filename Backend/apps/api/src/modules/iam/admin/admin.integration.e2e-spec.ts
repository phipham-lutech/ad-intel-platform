import { PERMISSION_KEYS } from "@adintel/shared";

import { createIntegrationHarness } from "./testing/integration-harness";
import { DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";

import type { IntegrationHarness, Session } from "./testing/integration-harness";

const PREFIX = "iam005-int-";
const databaseConfigured = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_REDIS_URL);
const suite = databaseConfigured ? describe : describe.skip;

if (!databaseConfigured) console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: admin integration test skipped");

const SETTING_KEYS = ["require_2fa_all", "session_idle_minutes", "max_failed_logins", "lockout_minutes"];

suite("admin API against real Postgres and Redis", () => {
  let h: IntegrationHarness;
  let admin: Session;
  let viewer: Session;
  let adminId: string;
  let viewerId: string;
  let appId: string;
  let savedSettings: { key: string; value: unknown }[];

  beforeAll(async () => {
    const harness = await createIntegrationHarness(PREFIX);
    if (harness === null) throw new Error("integration environment missing");
    h = harness;
    savedSettings = (
      await h.pool.query<{ key: string; value: unknown }>(
        "SELECT key, value FROM security_settings WHERE key = ANY($1::text[])",
        [SETTING_KEYS],
      )
    ).rows;
    await h.pool.query("DELETE FROM apps WHERE store_id LIKE $1", [`${PREFIX}%`]);
    const app = await h.pool.query<{ id: string }>(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'Int App', 'iaa') RETURNING id",
      [`${PREFIX}app`],
    );
    appId = app.rows[0]?.id ?? "";
    adminId = await h.addUser("admin", "admin");
    viewerId = await h.addUser("viewer", "viewer");
    admin = await h.login("admin");
    viewer = await h.login("viewer");
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await h.pool.query("DELETE FROM user_app_scope WHERE app_id = $1", [appId]);
    await h.pool.query("DELETE FROM security_settings WHERE key = ANY($1::text[])", [SETTING_KEYS]);
    for (const row of savedSettings) {
      await h.pool.query("INSERT INTO security_settings (key, value) VALUES ($1, $2::jsonb)", [
        row.key,
        JSON.stringify(row.value),
      ]);
    }
    await h.pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await h.close();
  });

  it("refuses an override save without step-up (401 STEP_UP_REQUIRED) and writes nothing", async () => {
    const result = await h.call("PUT", `/users/${viewerId}/overrides`, admin, {
      grant: ["users.view"],
      revoke: [],
    });
    expect(result).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
    const rows = await h.pool.query("SELECT 1 FROM user_permission_overrides WHERE user_id = $1", [viewerId]);
    expect(rows.rowCount).toBe(0);
  });

  describe("after step-up", () => {
    beforeAll(async () => {
      await h.stepUp(admin);
    });

    it("stores overrides, invalidates the target's cached access and lists them back", async () => {
      expect((await h.call("GET", "/users", viewer)).status).toBe(403);
      const saved = await h.call("PUT", `/users/${viewerId}/overrides`, admin, {
        grant: ["users.view"],
        revoke: ["campaigns.view"],
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ user_id: viewerId, grant: ["users.view"], revoke: ["campaigns.view"] });
      const rows = await h.pool.query<{ permission: string; effect: string; created_by: string }>(
        `SELECT permission, effect, created_by::text FROM user_permission_overrides
         WHERE user_id = $1 ORDER BY permission`,
        [viewerId],
      );
      expect(rows.rows).toEqual([
        { permission: "campaigns.view", effect: "revoke", created_by: adminId },
        { permission: "users.view", effect: "grant", created_by: adminId },
      ]);
      expect((await h.call("GET", "/users", viewer)).status).toBe(200);
      expect((await h.call("GET", `/users/${viewerId}/overrides`, admin)).body).toEqual(saved.body);
      expect(h.audit.entries.at(-1)).toMatchObject({ actorUserId: adminId, entityId: viewerId });
    });

    it("answers 409 SELF_LOCKOUT when an admin revokes users.update from themselves", async () => {
      const result = await h.call("PUT", `/users/${adminId}/overrides`, admin, { grant: [], revoke: ["users.update"] });
      expect(result).toEqual({ status: 409, body: { code: "SELF_LOCKOUT", params: { permission: "users.update" } } });
      const rows = await h.pool.query("SELECT 1 FROM user_permission_overrides WHERE user_id = $1", [adminId]);
      expect(rows.rowCount).toBe(0);
    });

    it("creates a user with a scrypt hash, rejects a duplicate and lists it by search", async () => {
      const body = {
        email: `${PREFIX}New@Lutech.vn`,
        display_name: "New Person",
        role_ids: [h.roleId("viewer")],
        initial_password: "a long enough password",
      };
      const created = await h.call("POST", "/users", admin, body);
      expect(created.status).toBe(201);
      const id = (created.body as { id: string }).id;
      const row = (await h.pool.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [id]))
        .rows[0];
      expect(row?.password_hash).toMatch(/^scrypt\$/);
      expect(row?.password_hash).not.toContain("a long enough password");
      expect((await h.call("POST", "/users", admin, body)).body).toEqual({
        code: "EMAIL_TAKEN",
        params: { field: "email" },
      });
      const found = await h.call("GET", `/users?q=${encodeURIComponent("new person")}`, admin);
      expect((found.body as { items: { id: string }[] }).items.map((user) => user.id)).toEqual([id]);

      const disabled = await h.call("PATCH", `/users/${id}`, admin, { status: "disabled", display_name: "Gone" });
      expect(disabled.body).toMatchObject({ status: "disabled", display_name: "Gone" });
    });

    it("pages users by email without repeating or skipping any", async () => {
      const seen: string[] = [];
      let cursor = "";
      for (let page = 0; page < 20; page += 1) {
        const result = await h.call("GET", `/users?limit=1${cursor === "" ? "" : `&cursor=${cursor}`}`, admin);
        const body = result.body as { items: { email: string }[]; next_cursor: string | null };
        seen.push(...body.items.map((user) => user.email));
        if (body.next_cursor === null) break;
        cursor = body.next_cursor;
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect([...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(seen);
      expect(seen).toEqual(expect.arrayContaining([`${PREFIX}admin@lutech.vn`, `${PREFIX}viewer@lutech.vn`]));
    });

    it("creates and updates a role with permissions and require_2fa, and counts its users", async () => {
      const created = await h.call("POST", "/roles", admin, {
        name: `${PREFIX}Analyst`,
        level: "member",
        require_2fa: true,
        permissions: ["insights.view", "overview.view"],
      });
      expect(created.status).toBe(201);
      const role = created.body as { id: string; permissions: string[] };
      expect(role.permissions).toEqual(["overview.view", "insights.view"]);
      const row = (
        await h.pool.query<{ code: string; require_2fa: boolean; is_system: boolean }>(
          "SELECT code, require_2fa, is_system FROM roles WHERE id = $1",
          [role.id],
        )
      ).rows[0];
      expect(row).toEqual({ code: "iam005_int_analyst", require_2fa: true, is_system: false });
      expect(
        (
          await h.call("POST", "/roles", admin, {
            name: `${PREFIX}analyst`,
            level: "member",
            require_2fa: false,
            permissions: [],
          })
        ).status,
      ).toBe(409);

      const moved = await h.call("PATCH", `/users/${viewerId}`, admin, { role_ids: [role.id] });
      expect(moved.status).toBe(200);
      const updated = await h.call("PUT", `/roles/${role.id}`, admin, {
        name: `${PREFIX}Analyst`,
        level: "member",
        require_2fa: false,
        permissions: ["overview.view"],
      });
      expect(updated.body).toMatchObject({ require_2fa: false, permissions: ["overview.view"], user_count: 1 });
      await h.call("PATCH", `/users/${viewerId}`, admin, { role_ids: [h.roleId("viewer")] });
    });

    it("refuses removing roles.update from the caller's own role", async () => {
      const result = await h.call("PUT", `/roles/${h.roleId("admin")}`, admin, {
        name: `${PREFIX}Admin`,
        level: "branch",
        require_2fa: false,
        permissions: ["overview.view"],
      });
      expect(result.status).toBe(409);
      const count = await h.pool.query("SELECT 1 FROM role_permissions WHERE role_id = $1", [h.roleId("admin")]);
      expect(count.rowCount).toBe(PERMISSION_KEYS.length);
    });

    it("creates a user with overrides, deletes them softly and lets the email be used again", async () => {
      const body = {
        email: `${PREFIX}leaver@lutech.vn`,
        display_name: "Leaver",
        role_ids: [h.roleId("viewer")],
        initial_password: "a long enough password",
        overrides: { grant: ["users.view"], revoke: ["campaigns.view"] },
      };
      const created = await h.call("POST", "/users", admin, body);
      expect(created.status).toBe(201);
      const id = (created.body as { id: string }).id;
      const stored = await h.call("GET", `/users/${id}/overrides`, admin);
      expect(stored.body).toMatchObject(body.overrides);

      expect((await h.call("DELETE", `/users/${id}`, admin)).status).toBe(204);
      const row = await h.pool.query(
        "SELECT status, deleted_by::text, deleted_at IS NOT NULL AS deleted FROM users WHERE id = $1",
        [id],
      );
      expect(row.rows).toEqual([{ status: "disabled", deleted_by: adminId, deleted: true }]);
      const found = await h.call("GET", `/users?q=${encodeURIComponent(body.email)}`, admin);
      expect((found.body as { items: unknown[] }).items).toEqual([]);
      const again = await h.call("POST", "/users", admin, body);
      expect(again.status).toBe(201);
      expect((again.body as { id: string }).id).not.toBe(id);
    });

    it("deletes a role only once nobody holds it", async () => {
      const role = { name: `${PREFIX}Temp`, level: "member", require_2fa: false, permissions: ["overview.view"] };
      const id = ((await h.call("POST", "/roles", admin, role)).body as { id: string }).id;
      await h.call("PATCH", `/users/${viewerId}`, admin, { role_ids: [id] });
      expect((await h.call("DELETE", `/roles/${id}`, admin)).body).toEqual({
        code: "ROLE_IN_USE",
        params: { user_count: 1 },
      });
      await h.call("PATCH", `/users/${viewerId}`, admin, { role_ids: [h.roleId("viewer")] });
      expect((await h.call("DELETE", `/roles/${id}`, admin)).status).toBe(204);
      expect((await h.pool.query("SELECT 1 FROM roles WHERE id = $1", [id])).rowCount).toBe(0);
    });

    it("never lets two System Admins remove each other at the same moment", async () => {
      const others = await h.pool.query<{ id: string }>(
        `UPDATE users SET status = 'disabled'
         WHERE status = 'active' AND role_id IN (SELECT id FROM roles WHERE level = 'system') RETURNING id`,
      );
      try {
        const ids = [await h.addUser("root-a", "system_admin"), await h.addUser("root-b", "system_admin")] as const;
        const [a, b] = [await h.login("root-a"), await h.login("root-b")];
        await h.stepUp(a);
        await h.stepUp(b);
        const results = await Promise.all([
          h.call("PATCH", `/users/${ids[1]}`, a, { role_ids: [h.roleId("admin")] }),
          h.call("PATCH", `/users/${ids[0]}`, b, { role_ids: [h.roleId("admin")] }),
        ]);
        expect(results.filter((result) => result.status === 200)).toHaveLength(1);
        const left = await h.pool.query(
          "SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE r.level = 'system' AND u.status = 'active'",
        );
        expect(left.rowCount).toBe(1);
      } finally {
        await h.pool.query("UPDATE users SET status = 'active' WHERE id = ANY($1::uuid[])", [
          others.rows.map((row) => row.id),
        ]);
      }
    });

    it("limits a Leader to the members of their Teams, and keeps Teams in step with Role changes", async () => {
      const leaderId = await h.addUser("leader", "leader");
      const memberId = await h.addUser("member", "operator");
      const spareId = await h.addUser("spare", "operator");
      const leader = await h.login("leader");
      const input = { name: `${PREFIX}Puzzle`, leader_ids: [leaderId], member_ids: [memberId] };
      const created = await h.call("POST", "/teams", admin, input);
      expect(created).toMatchObject({
        status: 201,
        body: { name: input.name, leaders: [{ id: leaderId }], members: [{ id: memberId, display_name: "member" }] },
      });
      const teamId = (created.body as { id: string }).id;

      const seen = (await h.call("GET", "/users", leader)).body as { items: unknown[] };
      expect(seen.items).toMatchObject([
        { id: memberId, role_level: "member", teams: [{ id: teamId, name: input.name }] },
      ]);
      expect((await h.call("GET", `/users/${memberId}/overrides`, leader)).status).toBe(200);
      expect((await h.call("GET", `/users/${spareId}/overrides`, leader)).status).toBe(404);
      expect((await h.call("GET", "/teams", leader)).body).toEqual({ items: [created.body] });

      const second = { name: `${PREFIX}Casual`, leader_ids: [], member_ids: [spareId, memberId] };
      expect((await h.call("POST", "/teams", admin, second)).body).toEqual({
        code: "TEAM_MEMBER_TAKEN",
        params: { user_ids: [memberId] },
      });
      const sameName = { ...second, name: input.name.toUpperCase(), member_ids: [spareId] };
      expect((await h.call("POST", "/teams", admin, sameName)).body).toMatchObject({ code: "TEAM_NAME_TAKEN" });
      expect((await h.call("POST", "/teams", admin, { ...second, member_ids: [leaderId] })).body).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "member_ids" },
      });
      const both = [
        { ...second, member_ids: [spareId] },
        { ...second, name: `${PREFIX}Idle`, member_ids: [spareId] },
      ];
      const raced = await Promise.all(both.map((body) => h.call("POST", "/teams", admin, body)));
      expect(raced.map((result) => result.status).sort()).toEqual([201, 409]);

      await h.call("PATCH", `/users/${memberId}`, admin, { role_ids: [h.roleId("leader")] });
      expect((await h.call("GET", "/users", leader)).body).toMatchObject({ items: [] });
      const renamed = { name: `${PREFIX}Puzzle 2`, leader_ids: [leaderId, memberId], member_ids: [] };
      expect((await h.call("PUT", `/teams/${teamId}`, admin, renamed)).body).toMatchObject({
        name: renamed.name,
        leaders: [{ id: leaderId }, { id: memberId }],
        members: [],
      });
      const level = { name: `${PREFIX}Leader`, level: "member", require_2fa: false, permissions: ["overview.view"] };
      expect((await h.call("PUT", `/roles/${h.roleId("leader")}`, admin, level)).body).toEqual({
        code: "ROLE_IS_SYSTEM",
      });
      await h.call("DELETE", `/users/${memberId}`, admin);
      expect((await h.call("GET", "/teams", leader)).body).toMatchObject({ items: [{ leaders: [{ id: leaderId }] }] });
      expect((await h.call("DELETE", `/teams/${teamId}`, admin)).status).toBe(204);
      expect((await h.call("DELETE", `/teams/${teamId}`, admin)).status).toBe(404);
    });

    it("changes the level of a Role only while nobody holds it", async () => {
      const role = { name: `${PREFIX}Level`, level: "member", require_2fa: false, permissions: ["overview.view"] };
      const id = ((await h.call("POST", "/roles", admin, role)).body as { id: string }).id;
      expect((await h.call("PUT", `/roles/${id}`, admin, { ...role, level: "leader" })).body).toMatchObject({
        level: "leader",
      });
      await h.call("PATCH", `/users/${viewerId}`, admin, { role_ids: [id] });
      expect((await h.call("PUT", `/roles/${id}`, admin, role)).body).toEqual({
        code: "ROLE_IN_USE",
        params: { user_count: 1 },
      });
      await h.call("PATCH", `/users/${viewerId}`, admin, { role_ids: [h.roleId("viewer")] });
    });

    it("assigns an App Scope and rejects an App that does not exist", async () => {
      const set = await h.call("PUT", `/users/${viewerId}/app-scope`, admin, { all: false, app_ids: [appId] });
      expect(set.body).toEqual({ user_id: viewerId, all: false, app_ids: [appId] });
      const user = (await h.pool.query<{ all_apps: boolean }>("SELECT all_apps FROM users WHERE id = $1", [viewerId]))
        .rows[0];
      expect(user?.all_apps).toBe(false);
      const unknown = await h.call("PUT", `/users/${viewerId}/app-scope`, admin, {
        all: false,
        app_ids: ["00000000-0000-4000-8000-0000000000ff"],
      });
      expect(unknown.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "app_ids" } });
      const rows = await h.pool.query("SELECT 1 FROM user_app_scope WHERE user_id = $1", [viewerId]);
      expect(rows.rowCount).toBe(1);

      const all = await h.call("PUT", `/users/${viewerId}/app-scope`, admin, { all: true, app_ids: [] });
      expect(all.body).toEqual({ user_id: viewerId, all: true, app_ids: [] });
      expect((await h.pool.query("SELECT 1 FROM user_app_scope WHERE user_id = $1", [viewerId])).rowCount).toBe(0);
    });

    it("reads and writes security settings in the keys the login code reads", async () => {
      const body = { require_2fa_all: false, session_idle_minutes: 240, lockout_attempts: 7, lockout_minutes: 20 };
      expect((await h.call("PUT", "/settings/security", admin, body)).body).toEqual(body);
      expect((await h.call("GET", "/settings/security", admin)).body).toEqual(body);
      const rows = await h.pool.query<{ key: string; value: unknown }>(
        "SELECT key, value FROM security_settings WHERE key = ANY($1::text[]) ORDER BY key",
        [SETTING_KEYS],
      );
      expect(rows.rows).toEqual([
        { key: "lockout_minutes", value: 20 },
        { key: "max_failed_logins", value: 7 },
        { key: "require_2fa_all", value: false },
        { key: "session_idle_minutes", value: 240 },
      ]);
    });
  });
});
