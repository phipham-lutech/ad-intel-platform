import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, UseGuards } from "@nestjs/common";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { MemoryAuditRepository } from "./memory-audit-repository";
import { API_PREFIX, configureApiPrefix } from "../../../../openapi/api-prefix";
import { AUTH_OPTIONS } from "../../auth/auth.config";
import { SessionGuard } from "../../auth/auth.guard";
import { AuthModule } from "../../auth/auth.module";
import { hashPassword } from "../../auth/password";
import { SESSION_STORE } from "../../auth/session/session-store";
import { MemorySessionStore } from "../../auth/testing/memory-session-store";
import { MemoryUserRepository } from "../../auth/testing/memory-user-repository";
import { FAST_SCRYPT, TEST_ENCRYPTION_KEY, TestClock, cookieValue } from "../../auth/testing/test-app";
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
import { Audit } from "../audit.context";
import { AuditModule } from "../audit.module";
import { AUDIT_REPOSITORY } from "../audit.types";

import type { MemoryUser } from "../../auth/testing/memory-user-repository";
import type { AuditRecorder } from "../audit.context";

export const PASSWORD = "correct horse battery staple";

@Controller("credentials")
@UseGuards(SessionGuard)
export class SampleCredentialsController {
  readonly store = new Map<string, Record<string, unknown>>([
    ["c1", { label: "Meta system user", secret: { access_token: "EAAB-old" }, status: "active" }],
  ]);

  @Get(":id")
  read(@Param("id") id: string): Record<string, unknown> {
    const found = this.store.get(id);
    if (!found) throw new NotFoundException();
    return { id, label: found.label };
  }

  @Put(":id")
  update(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Audit() audit: AuditRecorder,
  ): { id: string } {
    const before = this.store.get(id);
    if (!before) throw new NotFoundException();
    const after = { ...before, ...body };
    this.store.set(id, after);
    audit({ before, after, permission: "connections.manage" });
    return { id };
  }

  @Post()
  create(@Body() body: Record<string, unknown>): { ok: true } {
    this.store.set("new", body);
    return { ok: true };
  }

  @Delete(":id")
  remove(@Param("id") id: string): void {
    if (!this.store.delete(id)) throw new NotFoundException();
  }
}

@Controller("fx-rates")
@UseGuards(SessionGuard)
export class SampleFxRatesController {
  @Put(":date")
  override(@Param("date") date: string): { date: string } {
    return { date };
  }
}

export interface AuditTestApp {
  app: NestFastifyApplication;
  users: MemoryUserRepository;
  audit: MemoryAuditRepository;
  clock: TestClock;
  addUser: (email: string, permissions?: string[]) => Promise<string>;
  login: (email: string) => Promise<{ cookies: Record<string, string>; csrf: string }>;
  call: (
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    options?: { payload?: unknown; session?: { cookies: Record<string, string>; csrf: string } },
  ) => Promise<{ status: number; body: unknown }>;
}

export async function createAuditTestApp(): Promise<AuditTestApp> {
  const clock = new TestClock();
  const users = new MemoryUserRepository();
  const audit = new MemoryAuditRepository(clock.date, (userId) => users.users.get(userId)?.email ?? null);
  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, AuditModule],
    controllers: [SampleCredentialsController, SampleFxRatesController],
  })
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .overrideProvider(SESSION_STORE)
    .useValue(new MemorySessionStore(clock.now))
    .overrideProvider(TWO_FACTOR_REPOSITORY)
    .useValue(new MemoryTwoFactorRepository(users))
    .overrideProvider(TWO_FACTOR_STORE)
    .useValue(new MemoryTwoFactorStore(clock.now))
    .overrideProvider(STEP_UP_STORE)
    .useValue(new MemoryStepUpStore())
    .overrideProvider(TWO_FACTOR_OPTIONS)
    .useValue({ encryptionKey: TEST_ENCRYPTION_KEY })
    .overrideProvider(AUTH_OPTIONS)
    .useValue({ cookieSecure: true, scryptParams: FAST_SCRYPT, now: clock.date })
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(audit)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useLogger(false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const inject = app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());

  const call: AuditTestApp["call"] = async (method, path, options = {}) => {
    const headers: Record<string, string> = {};
    if (options.session) {
      headers.cookie = Object.entries(options.session.cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; ");
      headers["x-csrf-token"] = options.session.csrf;
    }
    const response = await inject({
      method,
      url: `${API_PREFIX}${path}`,
      headers,
      ...(options.payload === undefined ? {} : { payload: options.payload as Record<string, unknown> }),
    });
    return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
  };

  let counter = 0;
  const addUser: AuditTestApp["addUser"] = async (email, permissions = ["overview.view"]) => {
    counter += 1;
    const id = `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
    const extra: Partial<MemoryUser> = { permissions };
    users.add({ id, email, passwordHash: await hashPassword(PASSWORD, FAST_SCRYPT), ...extra });
    return id;
  };

  const login: AuditTestApp["login"] = async (email) => {
    const response = await inject({
      method: "POST",
      url: `${API_PREFIX}/auth/login`,
      payload: { email, password: PASSWORD },
    });
    const raw = response.headers["set-cookie"];
    const setCookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const sid = cookieValue(setCookies, "adintel_session") ?? "";
    const csrf = cookieValue(setCookies, "adintel_csrf") ?? "";
    return { cookies: { adintel_session: sid, adintel_csrf: csrf }, csrf };
  };

  return { app, users, audit, clock, addUser, login, call };
}
