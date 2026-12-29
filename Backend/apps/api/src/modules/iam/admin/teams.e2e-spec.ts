import { createAdminTestApp } from "./testing/admin-test-app";

import type { AdminTestApp } from "./testing/admin-test-app";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const LEADER = "00000000-0000-4000-8000-000000000002";
const CO_LEADER = "00000000-0000-4000-8000-000000000003";
const OPERATOR = "00000000-0000-4000-8000-000000000004";
const OUTSIDER = "00000000-0000-4000-8000-000000000005";
const MISSING = "00000000-0000-4000-8000-0000000000ff";
const APP_ONE = "00000000-0000-4000-8000-0000000000a1";
const APP_TWO = "00000000-0000-4000-8000-0000000000a2";

interface TeamBody {
  id: string;
  name: string;
  leaders: { id: string }[];
  members: { id: string }[];
}

describe("Teams and what a Leader manages", () => {
  let t: AdminTestApp;
  let admin: Record<string, string>;
  let leader: Record<string, string>;
  let teamId: string;

  const puzzle = { name: "Puzzle", leader_ids: [LEADER, CO_LEADER], member_ids: [OPERATOR] };
  const notFound = { status: 404, body: { code: "USER_NOT_FOUND" } };
  const adminOnly = { status: 403, body: { code: "ADMIN_LEVEL_REQUIRED" } };

  beforeEach(async () => {
    t = await createAdminTestApp();
    admin = await t.signIn(ADMIN, "branch_admin", { allApps: true });
    leader = await t.signIn(LEADER, "leader", { appIds: [APP_ONE], grants: ["fx.view"] });
    await t.signIn(CO_LEADER, "leader");
    await t.signIn(OPERATOR, "operator");
    await t.signIn(OUTSIDER, "operator");
    t.admin.apps.add(APP_ONE);
    t.admin.apps.add(APP_TWO);
    await t.stepUp(admin);
    await t.stepUp(leader);
    teamId = ((await t.send("POST", "/teams", admin, puzzle)).body as TeamBody).id;
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("managing Teams", () => {
    it("creates a Team with several Leaders and shows it on its people", async () => {
      const teams = ((await t.send("GET", "/teams", admin)).body as { items: TeamBody[] }).items;
      expect(teams).toMatchObject([
        { id: teamId, name: "Puzzle", leaders: [{ id: LEADER }, { id: CO_LEADER }], members: [{ id: OPERATOR }] },
      ]);
      const user = await t.send("GET", "/users?q=0004", admin);
      expect(user.body).toMatchObject({ items: [{ id: OPERATOR, teams: [{ id: teamId, name: "Puzzle" }] }] });
      expect(t.audit.entries[0]).toMatchObject({
        permission: "teams.manage",
        entityType: "teams",
        entityId: teamId,
        before: null,
        after: puzzle,
      });
    });

    it("replaces the name and the people, and deletes without touching the Users", async () => {
      const next = { name: "Casual", leader_ids: [LEADER], member_ids: [OUTSIDER, OUTSIDER] };
      const saved = await t.send("PUT", `/teams/${teamId}`, admin, next);
      expect(saved).toMatchObject({ status: 200, body: { name: "Casual", members: [{ id: OUTSIDER }] } });
      expect((await t.send("DELETE", `/teams/${teamId}`, admin)).status).toBe(204);
      expect((await t.send("DELETE", `/teams/${teamId}`, admin)).body).toEqual({ code: "TEAM_NOT_FOUND" });
      expect(t.admin.users.has(OUTSIDER)).toBe(true);
    });

    it.each([
      ["an Operator as Leader", { leader_ids: [OUTSIDER], member_ids: [] }, "leader_ids"],
      ["a Leader as member", { leader_ids: [], member_ids: [LEADER] }, "member_ids"],
      ["an unknown User", { leader_ids: [], member_ids: [MISSING] }, "member_ids"],
      ["a blank name", { name: " ", leader_ids: [], member_ids: [] }, "name"],
    ])("refuses %s", async (_label, change, field) => {
      const result = await t.send("POST", "/teams", admin, { name: "Other", ...change });
      expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
    });

    it("keeps an Operator in one Team and names unique", async () => {
      const taken = await t.send("POST", "/teams", admin, { name: "Other", leader_ids: [], member_ids: [OPERATOR] });
      expect(taken).toEqual({ status: 409, body: { code: "TEAM_MEMBER_TAKEN", params: { user_ids: [OPERATOR] } } });
      const name = await t.send("POST", "/teams", admin, { name: "puzzle", leader_ids: [], member_ids: [] });
      expect(name).toEqual({ status: 409, body: { code: "TEAM_NAME_TAKEN", params: { field: "name" } } });
    });

    it("takes a User out of the Team when their new Role no longer fits", async () => {
      await t.send("PATCH", `/users/${LEADER}`, admin, { role_ids: [t.admin.roleByCode("operator").id] });
      const teams = (await t.send("GET", "/teams", admin)).body as { items: TeamBody[] };
      expect(teams.items[0]?.leaders.map((user) => user.id)).toEqual([CO_LEADER]);
    });
  });

  describe("a Leader", () => {
    it("sees only the members of the Teams they lead, and only those Teams", async () => {
      await t.send("POST", "/teams", admin, { name: "Other", leader_ids: [CO_LEADER], member_ids: [OUTSIDER] });
      const users = (await t.send("GET", "/users", leader)).body as { items: { id: string }[] };
      expect(users.items.map((user) => user.id)).toEqual([OPERATOR]);
      const teams = (await t.send("GET", "/teams", leader)).body as { items: TeamBody[] };
      expect(teams.items.map((team) => team.id)).toEqual([teamId]);
    });

    it("grants a member what the Leader holds, and nothing beyond it", async () => {
      const path = `/users/${OPERATOR}/overrides`;
      expect((await t.send("PUT", path, leader, { grant: ["fx.view"], revoke: [] })).status).toBe(200);
      expect(await t.send("PUT", path, leader, { grant: ["fx.view", "formulas.manage"], revoke: [] })).toEqual({
        status: 403,
        body: { code: "PERMISSION_NOT_DELEGABLE", params: { permissions: ["formulas.manage"] } },
      });
      const scope = `/users/${OPERATOR}/app-scope`;
      expect((await t.send("PUT", scope, leader, { all: false, app_ids: [APP_ONE] })).status).toBe(200);
      expect((await t.send("PUT", scope, leader, { all: false, app_ids: [APP_TWO] })).body).toEqual({
        code: "APP_SCOPE_NOT_DELEGABLE",
      });
      expect((await t.send("PATCH", `/users/${OPERATOR}`, leader, { status: "disabled" })).status).toBe(200);
    });

    it("cannot tell that anybody else exists, not even themselves", async () => {
      for (const id of [OUTSIDER, CO_LEADER, ADMIN, LEADER, MISSING]) {
        expect(await t.send("GET", `/users/${id}/overrides`, leader)).toEqual(notFound);
        expect(await t.send("PATCH", `/users/${id}`, leader, { display_name: "x" })).toEqual(notFound);
        expect(await t.send("PUT", `/users/${id}/overrides`, leader, { grant: [], revoke: [] })).toEqual(notFound);
        expect(await t.send("PUT", `/users/${id}/app-scope`, leader, { all: false, app_ids: [] })).toEqual(notFound);
      }
    });

    it("stops managing a member as soon as they leave the Team", async () => {
      await t.send("PUT", `/teams/${teamId}`, admin, { ...puzzle, member_ids: [] });
      expect(await t.send("GET", `/users/${OPERATOR}/overrides`, leader)).toEqual(notFound);
    });

    it("cannot create or delete Users, change Roles or manage Teams, even with every permission for it", async () => {
      const grants = ["users.create", "users.delete", "roles.create", "roles.update", "roles.delete", "teams.manage"];
      const strong = await t.signIn(LEADER, "leader", { grants });
      await t.stepUp(strong);
      const operator = t.admin.roleByCode("operator").id;
      const role = { name: "X", level: "member", require_2fa: false, permissions: [] };
      const user = { email: "x@lutech.vn", display_name: "X", role_ids: [operator], initial_password: "x".repeat(12) };
      const attempts = [
        await t.send("POST", "/users", strong, user),
        await t.send("DELETE", `/users/${OPERATOR}`, strong),
        await t.send("PATCH", `/users/${OPERATOR}`, strong, { role_ids: [t.admin.roleByCode("viewer").id] }),
        await t.send("POST", "/roles", strong, role),
        await t.send("PUT", `/roles/${operator}`, strong, role),
        await t.send("DELETE", `/roles/${operator}`, strong),
        await t.send("POST", "/teams", strong, puzzle),
        await t.send("PUT", `/teams/${teamId}`, strong, puzzle),
        await t.send("DELETE", `/teams/${teamId}`, strong),
      ];
      for (const attempt of attempts) expect(attempt).toEqual(adminOnly);
    });
  });

  it("shows nobody to a User below Leader who was given users.view", async () => {
    const reader = await t.signIn(OUTSIDER, "operator", { grants: ["users.view", "teams.view"] });
    expect((await t.send("GET", "/users", reader)).body).toEqual({ items: [], next_cursor: null });
    expect((await t.send("GET", "/teams", reader)).body).toEqual({ items: [] });
    expect(await t.send("GET", `/users/${OPERATOR}/overrides`, reader)).toEqual(notFound);
  });

  it("leaves a Branch Admin without Data Health, audit, API keys and security", async () => {
    for (const path of ["/data-health/gaps", "/audit", "/api-keys", "/settings/security"]) {
      expect((await t.send("GET", path, admin)).body).toMatchObject({ code: "PERMISSION_DENIED" });
    }
  });
});
