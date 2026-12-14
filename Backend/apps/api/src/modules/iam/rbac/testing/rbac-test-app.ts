import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";

import { MemoryAccessCache } from "./memory-access-cache";
import { MemoryAccessRepository } from "./memory-access-repository";
import { AppModule } from "../../../../app.module";
import { API_PREFIX, configureApiPrefix } from "../../../../openapi/api-prefix";
import { AUDIT_REPOSITORY } from "../../audit/audit.types";
import { MemoryAuditRepository } from "../../audit/testing/memory-audit-repository";
import { AuthModule } from "../../auth/auth.module";
import { SESSION_STORE } from "../../auth/session/session-store";
import { MemorySessionStore } from "../../auth/testing/memory-session-store";
import { MemoryUserRepository } from "../../auth/testing/memory-user-repository";
import { TEST_ENCRYPTION_KEY } from "../../auth/testing/test-app";
import { USER_REPOSITORY } from "../../auth/users/user-repository";
import { STEP_UP_STORE } from "../../step-up/step-up.store";
import {
  MemoryStepUpStore,
  MemoryTwoFactorRepository,
  MemoryTwoFactorStore,
} from "../../two-factor/testing/memory-two-factor";
import { TWO_FACTOR_STORE } from "../../two-factor/two-factor-store";
import { TWO_FACTOR_OPTIONS } from "../../two-factor/two-factor.config";
import { TWO_FACTOR_REPOSITORY } from "../../two-factor/two-factor.repository";
import { ACCESS_CACHE } from "../access.cache";
import { ACCESS_REPOSITORY } from "../access.repository";
import { DefaultRolesSeeder } from "../default-roles.seeder";
import { RbacModule } from "../rbac.module";

import type { MemoryAccessUser } from "./memory-access-repository";
import type { Type } from "@nestjs/common";

export interface RbacTestAppOptions {
  // Build the whole AppModule (every real route) instead of AuthModule + RbacModule + the given controllers.
  fullApp?: boolean;
  controllers?: Type[];
  // Extra providers to replace, for modules that bring their own repositories or talk to another service.
  overrides?: { token: symbol | string; value: unknown }[];
  repository?: MemoryAccessRepository;
  // Extra provider overrides applied after the in-memory IAM stores, e.g. for modules outside IAM.
  configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  payload?: Record<string, unknown>;
}

export interface RequestResult {
  status: number;
  body: unknown;
}

export interface RbacTestApp {
  app: NestFastifyApplication;
  repository: MemoryAccessRepository;
  cache: MemoryAccessCache;
  sessions: MemorySessionStore;
  addUser: (userId: string, user: MemoryAccessUser) => Promise<Record<string, string>>;
  request: (
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    options?: RequestOptions,
  ) => Promise<RequestResult>;
}

const CSRF = "test-csrf-token";

export async function createRbacTestApp(options: RbacTestAppOptions = {}): Promise<RbacTestApp> {
  const repository = options.repository ?? new MemoryAccessRepository();
  const cache = new MemoryAccessCache();
  const sessions = new MemorySessionStore();
  const users = new MemoryUserRepository();
  const builder = options.fullApp
    ? Test.createTestingModule({ imports: [AppModule] })
    : Test.createTestingModule({ imports: [AuthModule, RbacModule], controllers: options.controllers ?? [] });
  for (const override of options.overrides ?? []) builder.overrideProvider(override.token).useValue(override.value);
  const overridden = builder
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .overrideProvider(SESSION_STORE)
    .useValue(sessions)
    .overrideProvider(TWO_FACTOR_REPOSITORY)
    .useValue(new MemoryTwoFactorRepository(users))
    .overrideProvider(TWO_FACTOR_STORE)
    .useValue(new MemoryTwoFactorStore(Date.now))
    .overrideProvider(STEP_UP_STORE)
    .useValue(new MemoryStepUpStore())
    .overrideProvider(TWO_FACTOR_OPTIONS)
    .useValue({ encryptionKey: TEST_ENCRYPTION_KEY })
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(
      new MemoryAuditRepository(
        () => new Date(),
        () => null,
      ),
    )
    .overrideProvider(ACCESS_REPOSITORY)
    .useValue(repository)
    .overrideProvider(ACCESS_CACHE)
    .useValue(cache)
    .overrideProvider(DefaultRolesSeeder)
    .useValue({});
  const moduleRef = await (options.configure?.(overridden) ?? overridden).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useLogger(false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  // Returns the headers of a signed-in request for that user: session cookie plus the matching CSRF header.
  const addUser: RbacTestApp["addUser"] = async (userId, user) => {
    repository.addUser(userId, user);
    users.add({
      id: userId,
      email: `${userId}@lutech.vn`,
      passwordHash: "unused",
      roleRequires2fa: user.mustEnrolTwoFactor === true,
    });
    const sessionId = await sessions.create({ userId, csrfToken: CSRF, createdAt: new Date().toISOString() });
    return { cookie: `adintel_session=${sessionId}`, "x-csrf-token": CSRF };
  };

  const request: RbacTestApp["request"] = async (method, path, requestOptions = {}) => {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: path.startsWith("/healthz") ? path : `${API_PREFIX}${path}`,
        headers: requestOptions.headers ?? {},
        ...(requestOptions.payload === undefined ? {} : { payload: requestOptions.payload }),
      });
    return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
  };

  return { app, repository, cache, sessions, addUser, request };
}
