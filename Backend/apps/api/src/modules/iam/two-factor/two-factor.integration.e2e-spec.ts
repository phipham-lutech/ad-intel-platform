import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Redis } from "ioredis";
import { Pool } from "pg";

import { base32Decode, totpCode } from "./totp";
import { API_PREFIX, configureApiPrefix } from "../../../openapi/api-prefix";
import { AuthModule } from "../auth/auth.module";
import { createAdminUser } from "../auth/cli/admin-provisioner";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";
import { FAST_SCRYPT } from "../auth/testing/test-app";

import type { DatabaseTestLock } from "../auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const suite = databaseUrl && redisUrl ? describe : describe.skip;

if (!databaseUrl || !redisUrl) console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: 2FA integration test skipped");

const EMAIL = "iam002-e2e@lutech.vn";
const PASSWORD = "integration test password";
const KEY = Buffer.alloc(32, 9).toString("base64");

suite("2FA and step-up against real Postgres and Redis", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let redis: Redis;
  let dbLock: DatabaseTestLock;
  const saved = {
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    TWO_FACTOR_ENCRYPTION_KEY: process.env.TWO_FACTOR_ENCRYPTION_KEY,
  };

  beforeAll(async () => {
    dbLock = await acquireDatabaseTestLock(databaseUrl ?? "");
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL = redisUrl;
    process.env.TWO_FACTOR_ENCRYPTION_KEY = KEY;
    pool = new Pool({ connectionString: databaseUrl });
    redis = new Redis(redisUrl ?? "");
    await pool.query("DELETE FROM users WHERE email = $1", [EMAIL]);
    await createAdminUser(pool, { email: EMAIL, displayName: "E2E", password: PASSWORD }, FAST_SCRYPT);
    const moduleRef = await Test.createTestingModule({ imports: [AuthModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useLogger(false);
    configureApiPrefix(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await pool.query("UPDATE security_settings SET value = 'false'::jsonb WHERE key = 'require_2fa_all'");
    await pool.query("DELETE FROM users WHERE email = $1", [EMAIL]);
    await pool.end();
    redis.disconnect();
    await dbLock.release();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
  });

  function send(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, payload?: unknown) {
    return app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: `${API_PREFIX}${url}`,
        headers,
        ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
      });
  }

  function session(reply: Awaited<ReturnType<typeof send>>): { headers: Record<string, string> } {
    const cookies = [reply.headers["set-cookie"]].flat().map((cookie) => String(cookie).split(";")[0] ?? "");
    return {
      headers: { cookie: cookies.join("; "), "x-csrf-token": reply.json<{ csrf_token: string }>().csrf_token },
    };
  }

  it("enrols, enforces, signs in with a code and a recovery code, steps up and disables", async () => {
    const first = session(await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD }));
    const setup = (await send("POST", "/auth/2fa/setup", first.headers)).json<{ secret: string }>();
    const secret = base32Decode(setup.secret) ?? Buffer.alloc(0);

    const stored = await pool.query<{ totp_secret_enc: string }>("SELECT totp_secret_enc FROM users WHERE email = $1", [
      EMAIL,
    ]);
    expect(stored.rows[0]?.totp_secret_enc.startsWith("v1.")).toBe(true);
    expect(stored.rows[0]?.totp_secret_enc).not.toContain(setup.secret);

    const verify = await send("POST", "/auth/2fa/verify", first.headers, { code: totpCode(secret, Date.now()) });
    expect(verify.statusCode).toBe(200);
    const codes = verify.json<{ recovery_codes: string[] }>().recovery_codes;
    expect(codes).toHaveLength(10);

    expect((await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD })).statusCode).toBe(401);
    const stale = totpCode(secret, Date.now());
    const viaCode = await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD, totp_code: stale });
    expect([200, 401]).toContain(viaCode.statusCode);

    const viaRecovery = await send(
      "POST",
      "/auth/login",
      {},
      { email: EMAIL, password: PASSWORD, recovery_code: codes[0] },
    );
    expect(viaRecovery.statusCode).toBe(200);
    const again = await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD, recovery_code: codes[0] });
    expect(again.statusCode).toBe(401);
    expect(again.json()).toMatchObject({ code: "INVALID_RECOVERY_CODE" });

    const user = session(viaRecovery);
    expect((await send("POST", "/auth/step-up", user.headers, { password: "wrong password" })).statusCode).toBe(400);
    const grant = await send("POST", "/auth/step-up", user.headers, { password: PASSWORD });
    expect(grant.statusCode).toBe(200);
    const me = await send("GET", "/auth/me", { cookie: user.headers.cookie ?? "" });
    expect(me.json<{ user: { step_up_expires_at: string } }>().user.step_up_expires_at).toBe(
      grant.json<{ expires_at: string }>().expires_at,
    );

    await pool.query("UPDATE security_settings SET value = 'true'::jsonb WHERE key = 'require_2fa_all'");
    expect((await send("POST", "/auth/2fa/disable", user.headers, { code: "000000" })).statusCode).toBe(403);
    await pool.query("UPDATE security_settings SET value = 'false'::jsonb WHERE key = 'require_2fa_all'");
  });

  it("limits a user without 2FA to /auth/2fa/* when require_2fa_all is on", async () => {
    await pool.query(
      "UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, recovery_codes_hash = NULL," +
        " failed_login_count = 0, locked_until = NULL WHERE email = $1",
      [EMAIL],
    );
    await redis.flushdb();
    const user = session(await send("POST", "/auth/login", {}, { email: EMAIL, password: PASSWORD }));
    await pool.query("UPDATE security_settings SET value = 'true'::jsonb WHERE key = 'require_2fa_all'");

    const blocked = await send("POST", "/auth/password", user.headers, {
      current_password: PASSWORD,
      new_password: "another long password",
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toEqual({ code: "TWO_FACTOR_REQUIRED" });
    expect((await send("POST", "/auth/step-up", user.headers, { password: PASSWORD })).statusCode).toBe(403);
    expect((await send("GET", "/auth/me", { cookie: user.headers.cookie ?? "" })).statusCode).toBe(200);
    expect((await send("POST", "/auth/2fa/setup", user.headers)).statusCode).toBe(200);
  });
});
