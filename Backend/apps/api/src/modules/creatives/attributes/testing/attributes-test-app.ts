import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { MemoryAttributeStore } from "./memory-attribute-store";
import { API_PREFIX, configureApiPrefix } from "../../../../openapi/api-prefix";
import { AuditModule } from "../../../iam/audit/audit.module";
import { AUDIT_REPOSITORY } from "../../../iam/audit/audit.types";
import { MemoryAuditRepository } from "../../../iam/audit/testing/memory-audit-repository";
import { AuthModule } from "../../../iam/auth/auth.module";
import { SESSION_STORE } from "../../../iam/auth/session/session-store";
import { MemorySessionStore } from "../../../iam/auth/testing/memory-session-store";
import { MemoryUserRepository } from "../../../iam/auth/testing/memory-user-repository";
import { TEST_ENCRYPTION_KEY } from "../../../iam/auth/testing/test-app";
import { USER_REPOSITORY } from "../../../iam/auth/users/user-repository";
import { ACCESS_CACHE } from "../../../iam/rbac/access.cache";
import { ACCESS_REPOSITORY } from "../../../iam/rbac/access.repository";
import { DefaultRolesSeeder } from "../../../iam/rbac/default-roles.seeder";
import { RbacModule } from "../../../iam/rbac/rbac.module";
import { MemoryAccessCache } from "../../../iam/rbac/testing/memory-access-cache";
import { MemoryAccessRepository } from "../../../iam/rbac/testing/memory-access-repository";
import { STEP_UP_STORE } from "../../../iam/step-up/step-up.store";
import {
  MemoryStepUpStore,
  MemoryTwoFactorRepository,
  MemoryTwoFactorStore,
} from "../../../iam/two-factor/testing/memory-two-factor";
import { TWO_FACTOR_STORE } from "../../../iam/two-factor/two-factor-store";
import { TWO_FACTOR_OPTIONS } from "../../../iam/two-factor/two-factor.config";
import { TWO_FACTOR_REPOSITORY } from "../../../iam/two-factor/two-factor.repository";
import { AttributesModule } from "../attributes.module";
import {
  ATTRIBUTE_REPOSITORY,
  CATALOG_REPOSITORY,
  CREATIVE_DETAIL_READER,
  NAMING_REPOSITORY,
} from "../attributes.types";

import type { CreativeDetail } from "../../../../openapi/contract/evaluation.dto";
import type { MemoryAccessUser } from "../../../iam/rbac/testing/memory-access-repository";
import type { Plain } from "../attributes.types";

const CSRF = "test-csrf-token";

export interface AttributesTestApp {
  app: NestFastifyApplication;
  store: MemoryAttributeStore;
  audit: MemoryAuditRepository;
  stepUp: MemoryStepUpStore;
  addUser: (userId: string, user: MemoryAccessUser) => Promise<Record<string, string>>;
  request: (
    method: "GET" | "POST" | "PUT",
    path: string,
    options?: { headers?: Record<string, string>; payload?: Record<string, unknown> },
  ) => Promise<{ status: number; body: unknown }>;
}

export async function createAttributesTestApp(): Promise<AttributesTestApp> {
  const store = new MemoryAttributeStore();
  const access = new MemoryAccessRepository();
  const sessions = new MemorySessionStore();
  const users = new MemoryUserRepository();
  const stepUp = new MemoryStepUpStore();
  const audit = new MemoryAuditRepository(
    () => new Date(),
    () => null,
  );
  const detail = {
    read: async (id: string): Promise<Plain<CreativeDetail> | null> => {
      const creative = store.creatives.get(id);
      if (creative === undefined) return null;
      const attributes = await store.listEffective(id);
      return { id, display_name: creative.displayName, attributes } as unknown as Plain<CreativeDetail>;
    },
  };
  const moduleRef = await Test.createTestingModule({ imports: [AuthModule, RbacModule, AuditModule, AttributesModule] })
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .overrideProvider(SESSION_STORE)
    .useValue(sessions)
    .overrideProvider(TWO_FACTOR_REPOSITORY)
    .useValue(new MemoryTwoFactorRepository(users))
    .overrideProvider(TWO_FACTOR_STORE)
    .useValue(new MemoryTwoFactorStore(Date.now))
    .overrideProvider(STEP_UP_STORE)
    .useValue(stepUp)
    .overrideProvider(TWO_FACTOR_OPTIONS)
    .useValue({ encryptionKey: TEST_ENCRYPTION_KEY })
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(audit)
    .overrideProvider(ACCESS_REPOSITORY)
    .useValue(access)
    .overrideProvider(ACCESS_CACHE)
    .useValue(new MemoryAccessCache())
    .overrideProvider(DefaultRolesSeeder)
    .useValue({})
    .overrideProvider(ATTRIBUTE_REPOSITORY)
    .useValue(store)
    .overrideProvider(NAMING_REPOSITORY)
    .useValue(store)
    .overrideProvider(CATALOG_REPOSITORY)
    .useValue(store)
    .overrideProvider(CREATIVE_DETAIL_READER)
    .useValue(detail)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useLogger(false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const addUser: AttributesTestApp["addUser"] = async (userId, user) => {
    access.addUser(userId, user);
    users.add({ id: userId, email: `${userId}@lutech.vn`, passwordHash: "unused" });
    const sessionId = await sessions.create({ userId, csrfToken: CSRF, createdAt: new Date().toISOString() });
    return { cookie: `adintel_session=${sessionId}`, "x-csrf-token": CSRF };
  };

  const request: AttributesTestApp["request"] = async (method, path, options = {}) => {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: `${API_PREFIX}${path}`,
        headers: options.headers ?? {},
        ...(options.payload === undefined ? {} : { payload: options.payload }),
      });
    return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
  };

  return { app, store, audit, stepUp, addUser, request };
}
