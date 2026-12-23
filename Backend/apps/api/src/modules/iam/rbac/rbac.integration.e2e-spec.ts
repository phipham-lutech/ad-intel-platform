import { DEFAULT_ROLES, PERMISSION_KEYS } from "@adintel/shared";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Redis } from "ioredis";
import { Pool } from "pg";

import { AccessService } from "./access.service";
import { DefaultRolesSeeder } from "./default-roles.seeder";
import { AppModule } from "../../../app.module";
import { API_PREFIX, configureApiPrefix } from "../../../openapi/api-prefix";
import { hashPassword } from "../auth/password";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";
import { cookieValue, FAST_SCRYPT } from "../auth/testing/test-app";

import type { DatabaseTestLock } from "../auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const suite = databaseUrl && redisUrl ? describe : describe.skip;

if (!databaseUrl || !redisUrl) console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: rbac integration test skipped");

const PREFIX = "iam003-e2e-";
const PASSWORD = "integration test password";
const SOME_UUID = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";

suite("rbac against real Postgres and Redis", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let redis: Redis;
  let dbLock: DatabaseTestLock;
  let access: AccessService;
  const saved = { DATABASE_URL: process.env.DATABASE_URL, REDIS_URL: process.env.REDIS_URL };
  const roleIds = new Map<string, string>();
  const userIds = new Map<string, string>();

  async function scalar(sql: string, values: unknown[]): Promise<string> {
    const row = (await pool.query<{ id: string }>(sql, values)).rows[0];
    if (!row) throw new Error("expected a row");
    return row.id;
  }

  async function addRole(code: string, permissions: readonly string[]): Promise<void> {
    const id = await scalar("INSERT INTO roles (code, name) VALUES ($1, $1) RETURNING id", [
      `${PREFIX.replaceAll("-", "_")}${code}`,
    ]);
    roleIds.set(code, id);
    await pool.query("INSERT INTO role_permissions (role_id, permission) SELECT $1, unnest($2::text[])", [
      id,
      [...permissions],
    ]);
  }

  async function addUser(name: string, role: string): Promise<string> {
    const hash = await hashPassword(PASSWORD, FAST_SCRYPT);
    const id = await scalar(
      "INSERT INTO users (email, display_name, password_hash, role_id, all_apps)" +
        " VALUES ($1, $2, $3, $4, true) RETURNING id",
      [`${PREFIX}${name}@lutech.vn`, name, hash, roleIds.get(role)],
    );
    userIds.set(name, id);
    return id;
  }

  async function login(name: string): Promise<Record<string, string>> {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: "POST",
        url: `${API_PREFIX}/auth/login`,
        payload: { email: `${PREFIX}${name}@lutech.vn`, password: PASSWORD },
      });
    expect(response.statusCode).toBe(200);
    const raw = response.headers["set-cookie"];
    const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    return {
      cookie: `adintel_session=${cookieValue(cookies, "adintel_session") ?? ""}`,
      "x-csrf-token": cookieValue(cookies, "adintel_csrf") ?? "",
    };
  }

  async function call(
    method: "GET" | "POST" | "PUT",
    path: string,
    headers: Record<string, string>,
  ): Promise<{ status: number; body: unknown }> {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method, url: `${API_PREFIX}${path}`, headers, ...(method === "GET" ? {} : { payload: {} }) });
    return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
  }

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM roles WHERE code LIKE $1", [`${PREFIX.replaceAll("-", "_")}%`]);
  }

  beforeAll(async () => {
    dbLock = await acquireDatabaseTestLock(databaseUrl ?? "");
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL = redisUrl;
    pool = new Pool({ connectionString: databaseUrl });
    redis = new Redis(redisUrl ?? "");
    await cleanup();
    const viewer = DEFAULT_ROLES.find((role) => role.code === "viewer");
    await addRole("viewer", viewer?.permissions ?? []);
    await addRole("admin", PERMISSION_KEYS);
    await addUser("viewer", "viewer");
    await addUser("admin", "admin");

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DefaultRolesSeeder)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useLogger(false);
    configureApiPrefix(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    access = app.get(AccessService);
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await cleanup();
    await pool.end();
    redis.disconnect();
    await dbLock.release();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
  });

  it("answers a viewer calling a connections.manage route with 403 and lets read routes through", async () => {
    const headers = await login("viewer");
    expect(await call("PUT", `/adjust-mappings/${SOME_UUID}`, headers)).toEqual({
      status: 403,
      body: { code: "PERMISSION_DENIED", params: { permissions: ["connections.manage"] } },
    });
    expect((await call("GET", "/overview", headers)).status).toBe(400);
    expect((await call("GET", "/auth/me", headers)).status).toBe(200);
  });

  it("caches the effective permissions in redis and applies a grant once the user is invalidated", async () => {
    const headers = await login("viewer");
    const userId = userIds.get("viewer") ?? "";
    await call("GET", "/overview", headers);
    expect(await redis.exists(`adintel:access:v1:entry:${userId}`)).toBe(1);

    await pool.query(
      "INSERT INTO user_permission_overrides (user_id, permission, effect) VALUES ($1, 'formulas.manage', 'grant')",
      [userId],
    );
    expect((await call("POST", "/formula-versions", headers)).status).toBe(403);

    await access.invalidateUser(userId);
    expect(await access.effectivePermissions(userId)).toContain("formulas.manage");
    // Past the permission guard the empty body is refused as a validation error.
    expect((await call("POST", "/formula-versions", headers)).status).toBe(400);

    await pool.query("DELETE FROM user_permission_overrides WHERE user_id = $1", [userId]);
    await access.invalidateUser(userId);
    expect((await call("POST", "/formula-versions", headers)).status).toBe(403);
  });

  it("blocks an admin whose users.manage was revoked, and keeps the rest of the role", async () => {
    const headers = await login("admin");
    const userId = userIds.get("admin") ?? "";
    expect((await call("GET", "/users", headers)).status).toBe(200);
    await pool.query(
      "INSERT INTO user_permission_overrides (user_id, permission, effect) VALUES ($1, 'users.manage', 'revoke')",
      [userId],
    );
    await access.invalidateUser(userId);
    expect(await call("PUT", `/users/${SOME_UUID}/overrides`, headers)).toEqual({
      status: 403,
      body: { code: "PERMISSION_DENIED", params: { permissions: ["users.manage"] } },
    });
    expect((await call("GET", "/users", headers)).status).toBe(200);
    await pool.query("DELETE FROM user_permission_overrides WHERE user_id = $1", [userId]);
    await access.invalidateUser(userId);
  });

  it("applies a changed role to every user after invalidateAllUsers", async () => {
    const headers = await login("viewer");
    const userId = userIds.get("viewer") ?? "";
    expect((await call("GET", "/audit", headers)).status).toBe(403);
    await pool.query("INSERT INTO role_permissions (role_id, permission) VALUES ($1, 'audit.view')", [
      roleIds.get("viewer"),
    ]);
    expect((await call("GET", "/audit", headers)).status).toBe(403);
    await access.invalidateAllUsers();
    expect((await call("GET", "/audit", headers)).status).toBe(200);
    await pool.query("DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'audit.view'", [
      roleIds.get("viewer"),
    ]);
    await access.invalidateAllUsers();
    expect(await access.effectivePermissions(userId)).not.toContain("audit.view");
  });

  it("ends the session of a user who was disabled", async () => {
    const headers = await login("viewer");
    const userId = userIds.get("viewer") ?? "";
    await pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [userId]);
    await access.invalidateUser(userId);
    expect(await call("GET", "/overview", headers)).toEqual({ status: 401, body: { code: "UNAUTHENTICATED" } });
    await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [userId]);
    await access.invalidateUser(userId);
    expect((await call("GET", "/overview", headers)).status).toBe(401);
  });
});
