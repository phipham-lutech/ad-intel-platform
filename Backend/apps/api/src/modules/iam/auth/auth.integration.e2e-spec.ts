import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";

import { AuthModule } from "./auth.module";
import { createAdminUser } from "./cli/admin-provisioner";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "./testing/database-test-lock";
import { FAST_SCRYPT } from "./testing/test-app";
import { API_PREFIX, configureApiPrefix } from "../../../openapi/api-prefix";

import type { DatabaseTestLock } from "./testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const suite = databaseUrl && redisUrl ? describe : describe.skip;

if (!databaseUrl || !redisUrl) console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: auth integration test skipped");

const EMAIL = "iam001-e2e@lutech.vn";
const PASSWORD = "integration test password";

suite("auth against real Postgres and Redis", () => {
  let app: NestFastifyApplication | undefined;
  let pool: Pool | undefined;
  let dbLock: DatabaseTestLock | undefined;
  const saved = { DATABASE_URL: process.env.DATABASE_URL, REDIS_URL: process.env.REDIS_URL };

  beforeAll(async () => {
    dbLock = await acquireDatabaseTestLock(databaseUrl ?? "");
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL = redisUrl;
    const created = new Pool({ connectionString: databaseUrl });
    pool = created;
    await createAdminUser(created, { email: EMAIL, displayName: "E2E", password: PASSWORD }, FAST_SCRYPT);
    const moduleRef = await Test.createTestingModule({ imports: [AuthModule] }).compile();
    const nest = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app = nest;
    nest.useLogger(false);
    configureApiPrefix(nest);
    await nest.init();
    await nest.getHttpAdapter().getInstance().ready();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    try {
      await app?.close();
      await pool?.query("DELETE FROM users WHERE email = $1", [EMAIL]);
    } finally {
      await pool?.end();
      await dbLock?.release();
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key);
        else process.env[key] = value;
      }
    }
  }, DATABASE_HOOK_TIMEOUT_MS);

  function server() {
    if (!app) throw new Error("auth integration app was not started");
    return app.getHttpAdapter().getInstance();
  }

  function db(): Pool {
    if (!pool) throw new Error("auth integration pool was not created");
    return pool;
  }

  function send(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, payload?: unknown) {
    return server().inject({
      method,
      url: `${API_PREFIX}${url}`,
      headers,
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
  }

  it("runs the full flow: login, me, csrf, lockout, logout", async () => {
    const login = await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD });
    expect(login.statusCode).toBe(200);
    const cookies = [login.headers["set-cookie"]].flat().map((cookie) => String(cookie).split(";")[0] ?? "");
    const cookieHeader = cookies.join("; ");
    const csrf = login.json<{ csrf_token: string }>().csrf_token;

    const me = await send("GET", "/auth/me", { cookie: cookieHeader });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { email: EMAIL, roles: ["system_admin"] }, csrf_token: csrf });

    expect((await send("POST", "/auth/logout", { cookie: cookieHeader })).statusCode).toBe(403);
    expect((await send("POST", "/auth/logout", { cookie: cookieHeader, "x-csrf-token": csrf })).statusCode).toBe(204);
    expect((await send("GET", "/auth/me", { cookie: cookieHeader })).statusCode).toBe(401);

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect((await send("POST", "/auth/login", {}, { email: EMAIL, password: "wrong" })).statusCode).toBe(401);
    }
    const locked = await send("POST", "/auth/login", {}, { email: EMAIL, password: "wrong" });
    expect(locked.statusCode).toBe(423);
    expect(locked.json()).toMatchObject({ code: "ACCOUNT_LOCKED" });
    expect((await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD })).statusCode).toBe(423);
  });

  it("verifies at most 5 passwords in a parallel burst and does not let the correct one clear the lock", async () => {
    await db().query("UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE email = $1", [EMAIL]);
    const guesses = [...Array.from({ length: 29 }, () => "wrong"), PASSWORD];
    const responses = await Promise.all(
      guesses.map((password) => send("POST", "/auth/login", {}, { email: EMAIL, password })),
    );
    const verified = responses.filter((response) => response.statusCode !== 423);
    expect(verified.length).toBeLessThanOrEqual(5);
    const row = await db().query<{ locked_until: Date | null }>("SELECT locked_until FROM users WHERE email = $1", [
      EMAIL,
    ]);
    expect(row.rows[0]?.locked_until).not.toBeNull();
    expect((await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD })).statusCode).toBe(423);
  });
});
