import { createAdminTestApp } from "./testing/admin-test-app";

import type { AdminTestApp } from "./testing/admin-test-app";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const VIEWER = "00000000-0000-4000-8000-000000000003";
const LEAVER = "00000000-0000-4000-8000-000000000005";

type Method = "POST" | "PUT" | "PATCH" | "DELETE";

describe("every write route of the admin API asks for step-up", () => {
  let t: AdminTestApp;
  let fresh: Record<string, string>;
  let routes: [Method, string, Record<string, unknown> | undefined][];

  beforeAll(async () => {
    t = await createAdminTestApp();
    fresh = await t.signIn(ADMIN, "admin", { allApps: true });
    await t.signIn(VIEWER, "viewer");
    await t.signIn(LEAVER, "viewer");
    const spare = await t.admin.createRole({
      code: "spare",
      name: "Spare",
      level: "member",
      require2fa: false,
      permissions: [],
    });
    if (spare === "conflict") throw new Error("role code taken");
    const viewerRole = t.admin.roleByCode("viewer").id;
    const key = await t.keys.insert({ name: "k", prefix: "aik_00000000", keyHash: "h", createdBy: ADMIN });
    const team = "00000000-0000-4000-8000-0000000000b1";
    const oldTeam = "00000000-0000-4000-8000-0000000000b2";
    t.admin.teams.set(team, { name: "Puzzle", leaderIds: [], memberIds: [] });
    t.admin.teams.set(oldTeam, { name: "Old", leaderIds: [], memberIds: [] });
    routes = [
      ["POST", "/teams", { name: "Casual", leader_ids: [], member_ids: [] }],
      ["PUT", `/teams/${team}`, { name: "Puzzle 2", leader_ids: [], member_ids: [] }],
      ["DELETE", `/teams/${oldTeam}`, undefined],
      [
        "POST",
        "/users",
        { email: "n@lutech.vn", display_name: "N", role_ids: [viewerRole], initial_password: "x".repeat(12) },
      ],
      ["PATCH", `/users/${VIEWER}`, { display_name: "Renamed" }],
      ["PUT", `/users/${VIEWER}/overrides`, { grant: [], revoke: [] }],
      ["PUT", `/users/${VIEWER}/app-scope`, { all: true, app_ids: [] }],
      ["POST", "/roles", { name: "New", level: "member", require_2fa: false, permissions: [] }],
      ["PUT", `/roles/${viewerRole}`, { name: "Viewer", level: "member", require_2fa: false, permissions: [] }],
      [
        "PUT",
        "/settings/security",
        { require_2fa_all: false, session_idle_minutes: 720, lockout_attempts: 5, lockout_minutes: 15 },
      ],
      ["POST", "/api-keys", { name: "k", scopes: ["export_cost"] }],
      ["DELETE", `/api-keys/${key.id}`, undefined],
      ["DELETE", `/users/${LEAVER}`, undefined],
      ["DELETE", `/roles/${spare.id}`, undefined],
    ];
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("answers 401 STEP_UP_REQUIRED to a caller who has not stepped up, and writes nothing", async () => {
    for (const [method, path, payload] of routes) {
      const result = await t.send(method, path, fresh, payload);
      expect({ route: `${method} ${path}`, ...result }).toEqual({
        route: `${method} ${path}`,
        status: 401,
        body: { code: "STEP_UP_REQUIRED" },
      });
    }
    expect(t.audit.entries).toHaveLength(0);
  });

  it("lets every one of those routes through once the session has stepped up", async () => {
    await t.stepUp(fresh);
    for (const [method, path, payload] of routes) {
      const result = await t.send(method, path, fresh, payload);
      expect({ route: `${method} ${path}`, ok: result.status >= 200 && result.status < 300 }).toEqual({
        route: `${method} ${path}`,
        ok: true,
      });
    }
    expect(t.audit.entries).toHaveLength(routes.length);
  });
});
