import { SecretCipher } from "@adintel/platform-clients";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { MemoryAiPurposeSettingsRepository } from "./memory-ai-purpose-settings";
import { MemoryConnectionsStore, MemoryMappingEvents } from "./memory-connections-store";
import { MemoryLlmKeyRepository } from "./memory-llm-keys";
import { scriptedConnectors } from "./scripted-connectors";
import { API_PREFIX, configureApiPrefix } from "../../../openapi/api-prefix";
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
import { AD_ACCOUNT_REPOSITORY } from "../ad-accounts/ad-account.repository";
import { AI_PURPOSE_SETTINGS_REPOSITORY } from "../ai-models/ai-purpose-settings.repository";
import { ConnectionsModule } from "../connections.module";
import { CONNECTIONS_CLOCK, SECRET_CIPHER } from "../connections.tokens";
import { CREDENTIAL_REPOSITORY } from "../credentials/credential.repository";
import { PLATFORM_CONNECTORS } from "../credentials/platform-connector";
import { LLM_KEY_REPOSITORY } from "../llm-keys/llm-key.repository";
import { ADJUST_TOKEN_SOURCE_CLIENT } from "../mappings/adjust-token-sync.service";
import { CampaignMappingService } from "../mappings/campaign-mapping.service";
import { MAPPING_EVENT_PUBLISHER } from "../mappings/mapping-event.publisher";
import { MAPPING_REPOSITORY } from "../mappings/mapping.repository";

import type { MemoryAccessUser } from "../../iam/rbac/testing/memory-access-repository";
import type { AdjustTokenSourceClient } from "../mappings/adjust-token-sync.service";

export const CIPHER_KEY = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
const CSRF = "test-csrf-token";

export interface RequestResult {
  status: number;
  body: unknown;
}

export interface ConnectionsTestApp {
  app: NestFastifyApplication;
  store: MemoryConnectionsStore;
  aiSettings: MemoryAiPurposeSettingsRepository;
  llmKeys: MemoryLlmKeyRepository;
  events: MemoryMappingEvents;
  connectors: ReturnType<typeof scriptedConnectors>;
  adjustClient: jest.Mocked<AdjustTokenSourceClient>;
  audit: MemoryAuditRepository;
  cipher: SecretCipher;
  campaigns: CampaignMappingService;
  clock: { current: Date };
  addUser: (userId: string, user: MemoryAccessUser) => Promise<Record<string, string>>;
  stepUp: (headers: Record<string, string>) => Promise<void>;
  request: (
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    options?: { headers?: Record<string, string>; payload?: unknown },
  ) => Promise<RequestResult>;
}

export async function createConnectionsTestApp(options: { withCipher?: boolean } = {}): Promise<ConnectionsTestApp> {
  const store = new MemoryConnectionsStore();
  const aiSettings = new MemoryAiPurposeSettingsRepository();
  const llmKeys = new MemoryLlmKeyRepository();
  const events = new MemoryMappingEvents();
  const connectors = scriptedConnectors();
  const adjustClient: jest.Mocked<AdjustTokenSourceClient> = {
    listApps: jest.fn<ReturnType<AdjustTokenSourceClient["listApps"]>, [string]>(() => Promise.resolve([])),
    fetchCampaignInstalls: jest.fn<
      ReturnType<AdjustTokenSourceClient["fetchCampaignInstalls"]>,
      Parameters<AdjustTokenSourceClient["fetchCampaignInstalls"]>
    >(() => Promise.resolve([])),
  };
  const cipher = new SecretCipher(CIPHER_KEY);
  const clock = { current: new Date("2026-12-14T08:00:00.000Z") };
  const repository = new MemoryAccessRepository();
  const sessions = new MemorySessionStore();
  const users = new MemoryUserRepository();
  const stepUpStore = new MemoryStepUpStore();
  const audit = new MemoryAuditRepository(
    () => new Date(),
    () => null,
  );
  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, RbacModule, AuditModule, ConnectionsModule],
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
    .overrideProvider(CREDENTIAL_REPOSITORY)
    .useValue(store.credentialRepository)
    .overrideProvider(AI_PURPOSE_SETTINGS_REPOSITORY)
    .useValue(aiSettings)
    .overrideProvider(LLM_KEY_REPOSITORY)
    .useValue(llmKeys)
    .overrideProvider(AD_ACCOUNT_REPOSITORY)
    .useValue(store.adAccountRepository)
    .overrideProvider(MAPPING_REPOSITORY)
    .useValue(store.mappingRepository)
    .overrideProvider(MAPPING_EVENT_PUBLISHER)
    .useValue(events)
    .overrideProvider(ADJUST_TOKEN_SOURCE_CLIENT)
    .useValue(adjustClient)
    .overrideProvider(PLATFORM_CONNECTORS)
    .useValue(connectors)
    .overrideProvider(SECRET_CIPHER)
    .useValue(options.withCipher === false ? null : cipher)
    .overrideProvider(CONNECTIONS_CLOCK)
    .useValue(() => clock.current)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useLogger(false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const addUser: ConnectionsTestApp["addUser"] = async (userId, user) => {
    repository.addUser(userId, user);
    users.add({ id: userId, email: `${userId}@lutech.vn`, passwordHash: "unused", roleRequires2fa: false });
    const sessionId = await sessions.create({ userId, csrfToken: CSRF, createdAt: new Date().toISOString() });
    return { cookie: `adintel_session=${sessionId}`, "x-csrf-token": CSRF };
  };

  const stepUp: ConnectionsTestApp["stepUp"] = async (headers) => {
    const sessionId = /adintel_session=([^;]+)/.exec(headers.cookie ?? "")?.[1] ?? "";
    await stepUpStore.grant(sessionId, new Date(Date.now() + 10 * 60 * 1000));
  };

  const request: ConnectionsTestApp["request"] = async (method, path, requestOptions = {}) => {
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

  return {
    app,
    store,
    aiSettings,
    llmKeys,
    events,
    connectors,
    adjustClient,
    audit,
    cipher,
    campaigns: app.get(CampaignMappingService),
    clock,
    addUser,
    stepUp,
    request,
  };
}
