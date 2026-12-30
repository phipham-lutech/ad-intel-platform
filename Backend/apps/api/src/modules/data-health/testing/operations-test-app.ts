import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { MemoryDataHealthStore, MemoryHoldEvents } from "./memory-data-health-store";
import { MemoryKeyUsageStore } from "./memory-key-usage-store";
import { API_PREFIX, configureApiPrefix } from "../../../openapi/api-prefix";
import { FORMULA_REPOSITORY } from "../../formulas/formula.repository";
import { FormulasModule } from "../../formulas/formulas.module";
import { MemoryFormulaStore } from "../../formulas/testing/memory-formula-store";
import { FX_EVENT_PUBLISHER } from "../../fx/fx-event.publisher";
import { FxModule } from "../../fx/fx.module";
import { FX_REPOSITORY } from "../../fx/fx.repository";
import { MemoryFxEvents, MemoryFxStore } from "../../fx/testing/memory-fx-store";
import { AuditModule } from "../../iam/audit/audit.module";
import { AUDIT_REPOSITORY } from "../../iam/audit/audit.types";
import { MemoryAuditRepository } from "../../iam/audit/testing/memory-audit-repository";
import { AuthModule } from "../../iam/auth/auth.module";
import { SESSION_STORE } from "../../iam/auth/session/session-store";
import { MemorySessionStore } from "../../iam/auth/testing/memory-session-store";
import { MemoryUserRepository } from "../../iam/auth/testing/memory-user-repository";
import { TEST_ENCRYPTION_KEY } from "../../iam/auth/testing/test-app";
import { USER_REPOSITORY } from "../../iam/auth/users/user-repository";
import { ACCESS_CACHE } from "../../iam/rbac/access.cache";
import { ACCESS_REPOSITORY } from "../../iam/rbac/access.repository";
import { DefaultRolesSeeder } from "../../iam/rbac/default-roles.seeder";
import { RbacModule } from "../../iam/rbac/rbac.module";
import { MemoryAccessCache } from "../../iam/rbac/testing/memory-access-cache";
import { MemoryAccessRepository } from "../../iam/rbac/testing/memory-access-repository";
import { STEP_UP_STORE } from "../../iam/step-up/step-up.store";
import {
  MemoryStepUpStore,
  MemoryTwoFactorRepository,
  MemoryTwoFactorStore,
} from "../../iam/two-factor/testing/memory-two-factor";
import { TWO_FACTOR_STORE } from "../../iam/two-factor/two-factor-store";
import { TWO_FACTOR_OPTIONS } from "../../iam/two-factor/two-factor.config";
import { TWO_FACTOR_REPOSITORY } from "../../iam/two-factor/two-factor.repository";
import { DataHealthModule } from "../data-health.module";
import { DATA_HEALTH_REPOSITORY } from "../data-health.repository";
import { HOLD_EVENT_PUBLISHER } from "../hold-event.publisher";
import { KEY_USAGE_REPOSITORY } from "../key-usage/key-usage.repository";

import type { MemoryAccessUser } from "../../iam/rbac/testing/memory-access-repository";

const CSRF = "test-csrf-token";

export interface RequestResult {
  status: number;
  body: unknown;
}

export interface OperationsTestApp {
  app: NestFastifyApplication;
  health: MemoryDataHealthStore;
  keyUsage: MemoryKeyUsageStore;
  holdEvents: MemoryHoldEvents;
  formulas: MemoryFormulaStore;
  fx: MemoryFxStore;
  fxEvents: MemoryFxEvents;
  audit: MemoryAuditRepository;
  addUser: (userId: string, user: MemoryAccessUser) => Promise<Record<string, string>>;
  stepUp: (headers: Record<string, string>) => Promise<void>;
  request: (
    method: "GET" | "POST" | "PUT" | "PATCH",
    path: string,
    options?: { headers?: Record<string, string>; payload?: unknown },
  ) => Promise<RequestResult>;
}

// The three operations modules (Data Health, Formula Versions, FX) behind the real guards, with in-memory repositories.
export async function createOperationsTestApp(): Promise<OperationsTestApp> {
  const health = new MemoryDataHealthStore();
  const keyUsage = new MemoryKeyUsageStore();
  const holdEvents = new MemoryHoldEvents();
  const formulas = new MemoryFormulaStore();
  const fx = new MemoryFxStore();
  const fxEvents = new MemoryFxEvents();
  const repository = new MemoryAccessRepository();
  const sessions = new MemorySessionStore();
  const users = new MemoryUserRepository();
  const stepUpStore = new MemoryStepUpStore();
  const audit = new MemoryAuditRepository(
    () => new Date(),
    () => null,
  );
  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, RbacModule, AuditModule, DataHealthModule, FormulasModule, FxModule],
  })
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .overrideProvider(SESSION_STORE)
    .useValue(sessions)
    .overrideProvider(TWO_FACTOR_REPOSITORY)
    .useValue(new MemoryTwoFactorRepository(users))
    .overrideProvider(TWO_FACTOR_STORE)
    .useValue(new MemoryTwoFactorStore(Date.now))
    .overrideProvider(STEP_UP_STORE)
    .useValue(stepUpStore)
    .overrideProvider(TWO_FACTOR_OPTIONS)
    .useValue({ encryptionKey: TEST_ENCRYPTION_KEY })
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(audit)
    .overrideProvider(ACCESS_REPOSITORY)
    .useValue(repository)
    .overrideProvider(ACCESS_CACHE)
    .useValue(new MemoryAccessCache())
    .overrideProvider(DefaultRolesSeeder)
    .useValue({})
    .overrideProvider(DATA_HEALTH_REPOSITORY)
    .useValue(health.repository)
    .overrideProvider(KEY_USAGE_REPOSITORY)
    .useValue(keyUsage.repository)
    .overrideProvider(HOLD_EVENT_PUBLISHER)
    .useValue(holdEvents)
    .overrideProvider(FORMULA_REPOSITORY)
    .useValue(formulas.repository)
    .overrideProvider(FX_REPOSITORY)
    .useValue(fx.repository)
    .overrideProvider(FX_EVENT_PUBLISHER)
    .useValue(fxEvents)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useLogger(false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const addUser: OperationsTestApp["addUser"] = async (userId, user) => {
    repository.addUser(userId, user);
    users.add({ id: userId, email: `${userId}@lutech.vn`, passwordHash: "unused", roleRequires2fa: false });
    const sessionId = await sessions.create({ userId, csrfToken: CSRF, createdAt: new Date().toISOString() });
    return { cookie: `adintel_session=${sessionId}`, "x-csrf-token": CSRF };
  };

  const stepUp: OperationsTestApp["stepUp"] = async (headers) => {
    const sessionId = /adintel_session=([^;]+)/.exec(headers.cookie ?? "")?.[1] ?? "";
    await stepUpStore.grant(sessionId, new Date(Date.now() + 10 * 60 * 1000));
  };

  const request: OperationsTestApp["request"] = async (method, path, requestOptions = {}) => {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: `${API_PREFIX}${path}`,
        headers: requestOptions.headers ?? {},
        ...(requestOptions.payload === undefined ? {} : { payload: requestOptions.payload as Record<string, unknown> }),
      });
    return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
  };

  return { app, health, keyUsage, holdEvents, formulas, fx, fxEvents, audit, addUser, stepUp, request };
}
