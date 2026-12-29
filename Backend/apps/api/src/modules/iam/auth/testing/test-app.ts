import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { API_PREFIX, configureApiPrefix } from "../../../../openapi/api-prefix";
import { STEP_UP_STORE } from "../../step-up/step-up.store";
import { TWO_FACTOR_STORE } from "../../two-factor/two-factor-store";
import { AUTH_OPTIONS } from "../auth.config";
import { AuthModule } from "../auth.module";
import { hashPassword } from "../password";
import { MemorySessionStore } from "./memory-session-store";
import { MemoryUserRepository } from "./memory-user-repository";
import {
  MemoryStepUpStore,
  MemoryTwoFactorRepository,
  MemoryTwoFactorStore,
} from "../../two-factor/testing/memory-two-factor";
import { TWO_FACTOR_OPTIONS } from "../../two-factor/two-factor.config";
import { TWO_FACTOR_REPOSITORY } from "../../two-factor/two-factor.repository";
import { SESSION_STORE } from "../session/session-store";
import { USER_REPOSITORY } from "../users/user-repository";

import type { MemoryUser } from "./memory-user-repository";
import type { LoggerService, Type } from "@nestjs/common";

export const FAST_SCRYPT = { N: 1024, r: 8, p: 1 };

export class TestClock {
  constructor(private current: number = Date.UTC(2026, 11, 14, 8, 0, 0)) {}

  now = (): number => this.current;
  date = (): Date => new Date(this.current);

  advance(ms: number): void {
    this.current += ms;
  }
}

export interface TestAuthApp {
  app: NestFastifyApplication;
  users: MemoryUserRepository;
  sessions: MemorySessionStore;
  twoFactorStore: MemoryTwoFactorStore;
  stepUpStore: MemoryStepUpStore;
  clock: TestClock;
  call: (method: "GET" | "POST" | "PUT", path: string, options?: CallOptions) => Promise<CallResult>;
  addUser: (email: string, password: string, extra?: Partial<MemoryUser>) => Promise<string>;
}

export interface CallOptions {
  payload?: unknown;
  cookies?: Record<string, string>;
  csrf?: string;
}

export interface CallResult {
  status: number;
  body: unknown;
  setCookies: string[];
}

export const TEST_ENCRYPTION_KEY = Buffer.alloc(32, 7);

export interface TestAppOptions {
  controllers?: Type[];
  encryptionKey?: Buffer | null;
  logger?: LoggerService;
  fastifyLogStream?: { write(message: string): void };
}

export async function createTestAuthApp(options: TestAppOptions = {}): Promise<TestAuthApp> {
  const clock = new TestClock();
  const users = new MemoryUserRepository();
  const sessions = new MemorySessionStore(clock.now);
  const twoFactorStore = new MemoryTwoFactorStore(clock.now);
  const stepUpStore = new MemoryStepUpStore();
  const moduleRef = await Test.createTestingModule({ imports: [AuthModule], controllers: options.controllers ?? [] })
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .overrideProvider(SESSION_STORE)
    .useValue(sessions)
    .overrideProvider(TWO_FACTOR_REPOSITORY)
    .useValue(new MemoryTwoFactorRepository(users))
    .overrideProvider(TWO_FACTOR_STORE)
    .useValue(twoFactorStore)
    .overrideProvider(STEP_UP_STORE)
    .useValue(stepUpStore)
    .overrideProvider(TWO_FACTOR_OPTIONS)
    .useValue({ encryptionKey: options.encryptionKey === undefined ? TEST_ENCRYPTION_KEY : options.encryptionKey })
    .overrideProvider(AUTH_OPTIONS)
    .useValue({ cookieSecure: true, scryptParams: FAST_SCRYPT, now: clock.date })
    .compile();
  const adapter = new FastifyAdapter(
    options.fastifyLogStream ? { logger: { level: "trace", stream: options.fastifyLogStream } } : {},
  );
  const app = moduleRef.createNestApplication<NestFastifyApplication>(adapter);
  app.useLogger(options.logger ?? false);
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const call: TestAuthApp["call"] = async (method, path, callOptions = {}) => {
    const headers: Record<string, string> = {};
    if (callOptions.cookies) {
      headers.cookie = Object.entries(callOptions.cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; ");
    }
    if (callOptions.csrf !== undefined) headers["x-csrf-token"] = callOptions.csrf;
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: `${API_PREFIX}${path}`,
        headers,
        ...(callOptions.payload === undefined ? {} : { payload: callOptions.payload as Record<string, unknown> }),
      });
    const raw = response.headers["set-cookie"];
    const setCookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    return {
      status: response.statusCode,
      body: response.body === "" ? null : response.json<unknown>(),
      setCookies,
    };
  };

  let counter = 0;
  const addUser: TestAuthApp["addUser"] = async (email, password, extra = {}) => {
    counter += 1;
    const id = `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
    users.add({ id, email, passwordHash: await hashPassword(password, FAST_SCRYPT), ...extra });
    return id;
  };

  return { app, users, sessions, twoFactorStore, stepUpStore, clock, call, addUser };
}

export function cookieValue(setCookies: string[], name: string): string | undefined {
  for (const cookie of setCookies) {
    const [pair] = cookie.split(";");
    if (pair?.startsWith(`${name}=`)) return decodeURIComponent(pair.slice(name.length + 1));
  }
  return undefined;
}
