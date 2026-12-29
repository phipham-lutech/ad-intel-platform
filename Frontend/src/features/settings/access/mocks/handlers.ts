import { delay, http, HttpResponse } from "msw";

import {
  ALL_KEYS,
  ME_USER_ID,
  PERMISSION_CATALOG,
  seedApiKeys,
  seedAudit,
  seedRoles,
  seedSecurity,
  seedTeams,
  seedUsers,
} from "./seed";

import type { Schemas } from "../../../../api/client";
import type { MockTeam } from "./seed";
import type { HttpHandler } from "msw";

const STEP_UP_WINDOW_MS = 10 * 60_000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_DELAY_MS = 3000;

export interface AccessStore {
  users: Schemas["User"][];
  roles: Schemas["Role"][];
  teams: MockTeam[];
  overrides: Map<string, Schemas["PermissionOverrides"]>;
  security: Schemas["SecuritySettings"];
  audit: Schemas["AuditEntry"][];
  apiKeys: Schemas["ApiKey"][];
  stepUpUntil: number;
  nextId: number;
}

export const createAccessStore = (): AccessStore => ({
  users: seedUsers(),
  roles: seedRoles(),
  teams: seedTeams(),
  overrides: new Map(),
  security: seedSecurity(),
  audit: seedAudit(),
  apiKeys: seedApiKeys(),
  stepUpUntil: 0,
  nextId: 1,
});

const error = (code: string, status: number, params: Record<string, unknown> = {}): Response =>
  HttpResponse.json({ code, params }, { status });

const withUserCounts = (store: AccessStore): Schemas["Role"][] =>
  store.roles.map((role) => ({
    ...role,
    user_count: store.users.filter((user) => user.role_ids.includes(role.id)).length,
  }));

const levelOf = (store: AccessStore, user: Schemas["User"]): Schemas["RoleLevel"] =>
  store.roles.find((role) => user.role_ids.includes(role.id))?.level ?? "member";

const inTeam = (team: MockTeam, userId: string): boolean =>
  team.leader_ids.includes(userId) || team.member_ids.includes(userId);

const userBody = (store: AccessStore, user: Schemas["User"]): Schemas["User"] => ({
  ...user,
  role_level: levelOf(store, user),
  teams: store.teams.filter((team) => inTeam(team, user.id)).map(({ id, name }) => ({ id, name })),
});

const teamBody = (store: AccessStore, team: MockTeam): Schemas["Team"] => {
  const people = (ids: readonly string[]): Schemas["TeamPerson"][] =>
    store.users
      .filter((user) => ids.includes(user.id))
      .map(({ id, email, display_name }) => ({ id, email, display_name }));
  return { id: team.id, name: team.name, leaders: people(team.leader_ids), members: people(team.member_ids) };
};

const teamProblem = (store: AccessStore, body: Schemas["TeamInput"], id: string | null): Response | null => {
  const others = store.teams.filter((team) => team.id !== id);
  if (others.some((team) => team.name.toLowerCase() === body.name.toLowerCase())) {
    return error("TEAM_NAME_TAKEN", 409, { field: "name" });
  }
  const taken = body.member_ids.filter((member) => others.some((team) => team.member_ids.includes(member)));
  return taken.length === 0 ? null : error("TEAM_MEMBER_TAKEN", 409, { user_ids: taken });
};

// A Role of another level takes the User out of the Team seats that no longer fit.
const leaveUnfitSeats = (store: AccessStore, user: Schemas["User"]): void => {
  const level = levelOf(store, user);
  for (const team of store.teams) {
    if (level !== "leader") team.leader_ids = team.leader_ids.filter((id) => id !== user.id);
    if (level !== "member") team.member_ids = team.member_ids.filter((id) => id !== user.id);
  }
};

const isLastSystemAdmin = (store: AccessStore, user: Schemas["User"]): boolean =>
  !store.users.some((other) => other.id !== user.id && other.status === "active" && levelOf(store, other) === "system");

const paginate = <T>(rows: readonly T[], params: URLSearchParams): { items: T[]; next_cursor: string | null } => {
  const limit = Math.min(Math.max(Number.parseInt(params.get("limit") ?? "", 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = params.get("cursor");
  const parsed = cursor === null ? 0 : Number.parseInt(atob(cursor), 10);
  const offset = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  const next = offset + limit;
  return { items: rows.slice(offset, next), next_cursor: next < rows.length ? btoa(String(next)) : null };
};

const effective = (store: AccessStore, user: Schemas["User"]): string[] => {
  if (levelOf(store, user) === "system") return [...ALL_KEYS];
  const keys = new Set<string>();
  for (const role of store.roles) {
    if (user.role_ids.includes(role.id)) for (const key of role.permissions) keys.add(key);
  }
  const override = store.overrides.get(user.id);
  for (const key of override?.grant ?? []) keys.add(key);
  for (const key of override?.revoke ?? []) keys.delete(key);
  return [...keys];
};

export const createAccessMockHandlers = (root: string, store: AccessStore = createAccessStore()): HttpHandler[] => {
  const record = (
    permission: string,
    action: string,
    target: string | null,
    before: object | null,
    after: object | null,
  ) => {
    store.audit.unshift({
      id: `a0d17000-0000-4000-8000-${String(1000 + store.nextId++).padStart(12, "0")}`,
      actor_id: ME_USER_ID,
      actor_email: "linh.nguyen@lutech.vn",
      permission,
      action,
      target_id: target,
      before: before as Record<string, unknown> | null,
      after: after as Record<string, unknown> | null,
      created_at: new Date().toISOString(),
    });
  };

  const gate = async (request: Request): Promise<Response | null> => {
    const wait = Number(request.headers.get("x-mock-delay"));
    if (Number.isFinite(wait) && wait > 0) await delay(Math.min(wait, MAX_DELAY_MS));
    if (request.headers.has("x-mock-error")) return error("MOCK_FORCED_ERROR", 500);
    return null;
  };

  const needStepUp = (): Response | null => (Date.now() < store.stepUpUntil ? null : error("STEP_UP_REQUIRED", 401));

  const newId = (prefix: string): string => `${prefix}-0000-4000-8000-${String(store.nextId++).padStart(12, "0")}`;

  return [
    http.get(`${root}/users`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      const params = new URL(request.url).searchParams;
      const q = params.get("q")?.toLowerCase() ?? "";
      const rows = store.users.filter(
        (user) => user.email.toLowerCase().includes(q) || user.display_name.toLowerCase().includes(q),
      );
      const page = paginate(rows, params);
      return HttpResponse.json({ ...page, items: page.items.map((user) => userBody(store, user)) });
    }),
    http.post(`${root}/users`, async ({ request }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const body = (await request.json()) as Schemas["UserCreate"];
      if (store.users.some((user) => user.email === body.email)) return error("EMAIL_TAKEN", 409);
      const user: Schemas["User"] = {
        id: newId("7c1a0b52"),
        email: body.email,
        display_name: body.display_name,
        status: "active",
        role_ids: body.role_ids,
        two_factor_enabled: false,
        app_scope: { all: false, app_ids: [] },
        role_level: "member",
        teams: [],
        last_login_at: null,
      };
      store.users.push(user);
      if (body.overrides) store.overrides.set(user.id, body.overrides);
      record("users.create", "POST /api/v1/users", user.id, null, { email: user.email, role_ids: user.role_ids });
      return HttpResponse.json(userBody(store, user), { status: 201 });
    }),
    http.patch(`${root}/users/:id`, async ({ request, params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const user = store.users.find((item) => item.id === params["id"]);
      if (!user) return error("NOT_FOUND", 404);
      const body = (await request.json()) as Schemas["UserUpdate"];
      const level = levelOf(store, user);
      const nextLevel = body.role_ids === undefined ? level : levelOf(store, { ...user, role_ids: body.role_ids });
      if (user.id === ME_USER_ID && (body.status === "disabled" || nextLevel !== level)) {
        return error("SELF_LOCKOUT", 409, { permission: "users.update" });
      }
      const steppingDown = level === "system" && (nextLevel !== "system" || body.status === "disabled");
      if (steppingDown && isLastSystemAdmin(store, user)) return error("LAST_SYSTEM_ADMIN", 409);
      const before = {
        display_name: user.display_name,
        status: user.status,
        role_ids: user.role_ids,
      };
      Object.assign(user, {
        ...(body.display_name === undefined ? {} : { display_name: body.display_name }),
        ...(body.status === undefined ? {} : { status: body.status }),
        ...(body.role_ids === undefined ? {} : { role_ids: body.role_ids }),
      });
      leaveUnfitSeats(store, user);
      record("users.update", "PATCH /api/v1/users/{id}", user.id, before, {
        display_name: user.display_name,
        status: user.status,
        role_ids: user.role_ids,
      });
      return HttpResponse.json(userBody(store, user));
    }),
    http.delete(`${root}/users/:id`, ({ params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const user = store.users.find((item) => item.id === params["id"]);
      if (!user) return error("USER_NOT_FOUND", 404);
      if (user.id === ME_USER_ID) return error("SELF_LOCKOUT", 409, { permission: "users.delete" });
      store.users = store.users.filter((item) => item.id !== user.id);
      for (const team of store.teams) {
        team.leader_ids = team.leader_ids.filter((id) => id !== user.id);
        team.member_ids = team.member_ids.filter((id) => id !== user.id);
      }
      store.overrides.delete(user.id);
      record("users.delete", "DELETE /api/v1/users/{id}", user.id, { email: user.email }, null);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${root}/users/:id/overrides`, async ({ request, params }) => {
      const forced = await gate(request);
      if (forced) return forced;
      const user = store.users.find((item) => item.id === params["id"]);
      if (!user) return error("NOT_FOUND", 404);
      const saved = store.overrides.get(user.id) ?? { grant: [], revoke: [] };
      const body: Schemas["UserOverrides"] = {
        ...saved,
        user_id: user.id,
        effective_permissions: effective(store, user),
      };
      return HttpResponse.json(body);
    }),
    http.put(`${root}/users/:id/overrides`, async ({ request, params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const user = store.users.find((item) => item.id === params["id"]);
      if (!user) return error("NOT_FOUND", 404);
      const body = (await request.json()) as Schemas["PermissionOverrides"];
      if (user.id === ME_USER_ID && body.revoke.includes("users.update")) {
        return error("SELF_LOCKOUT", 409, { permission: "users.update" });
      }
      const before = store.overrides.get(user.id) ?? { grant: [], revoke: [] };
      store.overrides.set(user.id, { grant: body.grant, revoke: body.revoke });
      record("users.update", "PUT /api/v1/users/{id}/overrides", user.id, before, body);
      const result: Schemas["UserOverrides"] = {
        ...body,
        user_id: user.id,
        effective_permissions: effective(store, user),
      };
      return HttpResponse.json(result);
    }),
    http.put(`${root}/users/:id/app-scope`, async ({ request, params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const user = store.users.find((item) => item.id === params["id"]);
      if (!user) return error("NOT_FOUND", 404);
      const body = (await request.json()) as Schemas["AppScope"];
      const before = user.app_scope;
      user.app_scope = { all: body.all, app_ids: body.app_ids };
      record("users.update", "PUT /api/v1/users/{id}/app-scope", user.id, before, user.app_scope);
      return HttpResponse.json({ ...user.app_scope, user_id: user.id });
    }),
    http.get(`${root}/roles`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      return HttpResponse.json({ items: withUserCounts(store) });
    }),
    http.post(`${root}/roles`, async ({ request }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const body = (await request.json()) as Schemas["RoleInput"];
      const role: Schemas["Role"] = { id: newId("5a1d0c10"), ...body, user_count: 0, is_system: false };
      store.roles.push(role);
      record("roles.create", "POST /api/v1/roles", role.id, null, body);
      return HttpResponse.json(role, { status: 201 });
    }),
    http.put(`${root}/roles/:id`, async ({ request, params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const role = store.roles.find((item) => item.id === params["id"]);
      if (!role) return error("NOT_FOUND", 404);
      const body = (await request.json()) as Schemas["RoleInput"];
      const held = withUserCounts(store).find((item) => item.id === role.id)?.user_count ?? 0;
      if (body.level !== role.level && role.is_system) return error("ROLE_IS_SYSTEM", 409);
      if (body.level !== role.level && held > 0) return error("ROLE_IN_USE", 409, { user_count: held });
      const before = {
        name: role.name,
        level: role.level,
        require_2fa: role.require_2fa,
        permissions: role.permissions,
      };
      Object.assign(role, body);
      record("roles.update", "PUT /api/v1/roles/{id}", role.id, before, body);
      return HttpResponse.json(withUserCounts(store).find((item) => item.id === role.id));
    }),
    http.delete(`${root}/roles/:id`, ({ params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const role = withUserCounts(store).find((item) => item.id === params["id"]);
      if (!role) return error("ROLE_NOT_FOUND", 404);
      if (role.is_system) return error("ROLE_IS_SYSTEM", 409);
      if (role.user_count > 0) return error("ROLE_IN_USE", 409, { user_count: role.user_count });
      store.roles = store.roles.filter((item) => item.id !== role.id);
      record("roles.delete", "DELETE /api/v1/roles/{id}", role.id, { name: role.name }, null);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${root}/teams`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      return HttpResponse.json({ items: store.teams.map((team) => teamBody(store, team)) });
    }),
    http.post(`${root}/teams`, async ({ request }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const body = (await request.json()) as Schemas["TeamInput"];
      const problem = teamProblem(store, body, null);
      if (problem) return problem;
      const team: MockTeam = { id: newId("7ea30000"), ...body };
      store.teams.push(team);
      record("teams.manage", "POST /api/v1/teams", team.id, null, body);
      return HttpResponse.json(teamBody(store, team), { status: 201 });
    }),
    http.put(`${root}/teams/:id`, async ({ request, params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const team = store.teams.find((item) => item.id === params["id"]);
      if (!team) return error("TEAM_NOT_FOUND", 404);
      const body = (await request.json()) as Schemas["TeamInput"];
      const problem = teamProblem(store, body, team.id);
      if (problem) return problem;
      const before = { name: team.name, leader_ids: team.leader_ids, member_ids: team.member_ids };
      Object.assign(team, body);
      record("teams.manage", "PUT /api/v1/teams/{id}", team.id, before, body);
      return HttpResponse.json(teamBody(store, team));
    }),
    http.delete(`${root}/teams/:id`, ({ params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const team = store.teams.find((item) => item.id === params["id"]);
      if (!team) return error("TEAM_NOT_FOUND", 404);
      store.teams = store.teams.filter((item) => item.id !== team.id);
      record("teams.manage", "DELETE /api/v1/teams/{id}", team.id, { name: team.name }, null);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${root}/permissions`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      return HttpResponse.json({ items: PERMISSION_CATALOG });
    }),
    http.get(`${root}/settings/security`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      return HttpResponse.json(store.security);
    }),
    http.put(`${root}/settings/security`, async ({ request }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const body = (await request.json()) as Schemas["SecuritySettings"];
      const before = store.security;
      store.security = body;
      record("security.manage", "PUT /api/v1/settings/security", null, before, body);
      return HttpResponse.json(body);
    }),
    http.get(`${root}/audit`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      const params = new URL(request.url).searchParams;
      const feature = params.get("feature");
      const actor = params.get("actor_id");
      const from = params.get("from");
      const to = params.get("to");
      const rows = store.audit.filter(
        (entry) =>
          (feature === null || entry.permission.startsWith(`${feature}.`)) &&
          (actor === null || entry.actor_id === actor) &&
          (from === null || Date.parse(entry.created_at) >= Date.parse(from)) &&
          (to === null || Date.parse(entry.created_at) <= Date.parse(to)),
      );
      return HttpResponse.json(paginate(rows, params));
    }),
    http.get(`${root}/api-keys`, async ({ request }) => {
      const forced = await gate(request);
      if (forced) return forced;
      return HttpResponse.json({ items: store.apiKeys });
    }),
    http.post(`${root}/api-keys`, async ({ request }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const body = (await request.json()) as Schemas["ApiKeyCreate"];
      const prefix = `aik_${newId("0").slice(-4)}`;
      const key: Schemas["ApiKey"] = {
        id: newId("c0ffee00"),
        name: body.name,
        prefix,
        scopes: body.scopes,
        last_used_at: null,
        revoked_at: null,
        created_at: new Date().toISOString(),
      };
      store.apiKeys.unshift(key);
      record("export_keys.manage", "POST /api/v1/api-keys", key.id, null, { name: key.name, scopes: key.scopes });
      return HttpResponse.json({ ...key, secret: `${prefix}.9d2c4b1e8f7a6b5c` }, { status: 201 });
    }),
    http.delete(`${root}/api-keys/:id`, ({ params }) => {
      const stepUp = needStepUp();
      if (stepUp) return stepUp;
      const key = store.apiKeys.find((item) => item.id === params["id"]);
      if (!key) return error("NOT_FOUND", 404);
      key.revoked_at = new Date().toISOString();
      record(
        "export_keys.manage",
        "DELETE /api/v1/api-keys/{id}",
        key.id,
        { revoked_at: null },
        { revoked_at: key.revoked_at },
      );
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${root}/auth/step-up`, async ({ request }) => {
      const body = (await request.json()) as Schemas["StepUpRequest"];
      const ok =
        body.totp_code !== undefined
          ? /^[0-9]{6}$/.test(body.totp_code)
          : (body.password ?? "") !== "" && body.password !== "wrong";
      if (!ok || body.totp_code === "000000") return error("INVALID_CREDENTIALS", 401);
      store.stepUpUntil = Date.now() + STEP_UP_WINDOW_MS;
      return HttpResponse.json({ expires_at: new Date(store.stepUpUntil).toISOString() });
    }),
  ];
};
