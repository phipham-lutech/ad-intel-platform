import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Redis } from "ioredis";
import { Pool } from "pg";

import { AppModule } from "../../../../app.module";
import { API_PREFIX, configureApiPrefix } from "../../../../openapi/api-prefix";
import { AUDIT_REPOSITORY } from "../../audit/audit.types";
import { MemoryAuditRepository } from "../../audit/testing/memory-audit-repository";
import { hashPassword } from "../../auth/password";
import { acquireDatabaseTestLock } from "../../auth/testing/database-test-lock";
import { cookieValue, FAST_SCRYPT } from "../../auth/testing/test-app";
import { DefaultRolesSeeder } from "../../rbac/default-roles.seeder";
import { TEST_ROLES } from "../../rbac/testing/test-roles";

import type { DatabaseTestLock } from "../../auth/testing/database-test-lock";

export const INTEGRATION_PASSWORD = "integration test password";

export interface Call {
  status: number;
  body: unknown;
}

export interface Session {
  headers: Record<string, string>;
}

export interface IntegrationHarness {
  app: NestFastifyApplication;
  pool: Pool;
  audit: MemoryAuditRepository;
  prefix: string;
  roleId: (code: string) => string;
  userId: (name: string) => string;
  addUser: (name: string, roleCode: string) => Promise<string>;
  login: (name: string) => Promise<Session>;
  stepUp: (session: Session) => Promise<void>;
  call: (
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    session: Session,
    payload?: unknown,
  ) => Promise<Call>;
  close: () => Promise<void>;
}

// Real Postgres and Redis, the whole AppModule. Roles, users and keys created here carry the prefix so cleanup never
// touches other rows. It creates its own copies of the test roles.
export async function createIntegrationHarness(prefix: string): Promise<IntegrationHarness | null> {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!databaseUrl || !redisUrl) return null;

  const lock: DatabaseTestLock = await acquireDatabaseTestLock(databaseUrl);
  const saved = { DATABASE_URL: process.env.DATABASE_URL, REDIS_URL: process.env.REDIS_URL };
  process.env.DATABASE_URL = databaseUrl;
  process.env.REDIS_URL = redisUrl;
  const pool = new Pool({ connectionString: databaseUrl });
  const redis = new Redis(redisUrl);
  const codePrefix = prefix.replaceAll("-", "_");
  const roleIds = new Map<string, string>();
  const userIds = new Map<string, string>();

  async function scalar(sql: string, values: unknown[]): Promise<string> {
    const row = (await pool.query<{ id: string }>(sql, values)).rows[0];
    if (!row) throw new Error("expected a row");
    return row.id;
  }

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM api_keys WHERE name LIKE $1", [`${prefix}%`]);
    await pool.query(
      "UPDATE security_settings SET updated_by = NULL WHERE updated_by IN (SELECT id FROM users WHERE email LIKE $1)",
      [`${prefix}%`],
    );
    // created_by is checked at the end of the statement, after the cascade it would need: clear the rows first.
    await pool.query(
      `DELETE FROM user_permission_overrides
       WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)
          OR created_by IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`${prefix}%`],
    );
    await pool.query("DELETE FROM teams WHERE name LIKE $1", [`${prefix}%`]);
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${prefix}%`]);
    await pool.query("DELETE FROM roles WHERE code LIKE $1", [`${codePrefix}%`]);
  }

  await cleanup();
  for (const role of TEST_ROLES) {
    const id = await scalar("INSERT INTO roles (code, name, is_system, level) VALUES ($1, $2, $3, $4) RETURNING id", [
      `${codePrefix}${role.code}`,
      `${prefix}${role.name}`,
      role.isSystem,
      role.level,
    ]);
    roleIds.set(role.code, id);
    await pool.query("INSERT INTO role_permissions (role_id, permission) SELECT $1, unnest($2::text[])", [
      id,
      [...role.permissions],
    ]);
  }

  const audit = new MemoryAuditRepository(
    () => new Date(),
    () => null,
  );
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DefaultRolesSeeder)
    .useValue({})
    // audit_log is append only and references users, so it cannot be cleaned up: keep audit rows in memory here.
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(audit)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useLogger(false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const inject = (method: string, url: string, headers: Record<string, string>, payload?: unknown) =>
    app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: method as "GET",
        url: `${API_PREFIX}${url}`,
        headers,
        ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
      });

  return {
    app,
    pool,
    audit,
    prefix,
    roleId: (code) => {
      const id = roleIds.get(code);
      if (id === undefined) throw new Error(`no role ${code}`);
      return id;
    },
    userId: (name) => {
      const id = userIds.get(name);
      if (id === undefined) throw new Error(`no user ${name}`);
      return id;
    },
    async addUser(name, roleCode) {
      const hash = await hashPassword(INTEGRATION_PASSWORD, FAST_SCRYPT);
      const id = await scalar(
        `INSERT INTO users (email, display_name, password_hash, role_id, all_apps)
         VALUES ($1, $2, $3, $4, true) RETURNING id`,
        [`${prefix}${name}@lutech.vn`, name, hash, roleIds.get(roleCode)],
      );
      userIds.set(name, id);
      return id;
    },
    async login(name) {
      const response = await inject(
        "POST",
        "/auth/login",
        {},
        { email: `${prefix}${name}@lutech.vn`, password: INTEGRATION_PASSWORD },
      );
      if (response.statusCode !== 200) throw new Error(`login ${name}: ${String(response.statusCode)}`);
      const raw = response.headers["set-cookie"];
      const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
      return {
        headers: {
          cookie: `adintel_session=${cookieValue(cookies, "adintel_session") ?? ""}`,
          "x-csrf-token": cookieValue(cookies, "adintel_csrf") ?? "",
        },
      };
    },
    async stepUp(session) {
      const response = await inject("POST", "/auth/step-up", session.headers, { password: INTEGRATION_PASSWORD });
      if (response.statusCode !== 200) throw new Error(`step-up: ${String(response.statusCode)}`);
    },
    async call(method, path, session, payload) {
      const response = await inject(method, path, session.headers, payload);
      return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
    },
    async close() {
      try {
        await app.close();
        await cleanup();
        await pool.end();
        redis.disconnect();
      } finally {
        await lock.release();
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) Reflect.deleteProperty(process.env, key);
          else process.env[key] = value;
        }
      }
    },
  };
}
