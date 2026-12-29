import { MemoryAdminRepository } from "./memory-admin-repository";
import { MemoryTeamRepository } from "./memory-team-repository";
import { API_KEY_REPOSITORY } from "../../api-keys/api-keys.types";
import { MemoryApiKeyRepository } from "../../api-keys/testing/memory-api-key-repository";
import { AUDIT_REPOSITORY } from "../../audit/audit.types";
import { AUTH_OPTIONS } from "../../auth/auth.config";
import { FAST_SCRYPT } from "../../auth/testing/test-app";
import { MemoryAccessRepository } from "../../rbac/testing/memory-access-repository";
import { createRbacTestApp } from "../../rbac/testing/rbac-test-app";
import { STEP_UP_STORE } from "../../step-up/step-up.store";
import { ADMIN_REPOSITORY } from "../admin.types";
import { TEAM_REPOSITORY } from "../teams.types";

import type { MemoryAuditRepository } from "../../audit/testing/memory-audit-repository";
import type { MemoryAccessUser } from "../../rbac/testing/memory-access-repository";
import type { RequestResult, RbacTestApp } from "../../rbac/testing/rbac-test-app";
import type { StepUpStore } from "../../step-up/step-up.store";

const STEP_UP_MINUTES = 10;

export interface AdminTestApp extends RbacTestApp {
  admin: MemoryAdminRepository;
  keys: MemoryApiKeyRepository;
  audit: MemoryAuditRepository;
  // A signed-in user of the given test role, known to both the access and the admin repositories.
  signIn: (userId: string, roleCode: string, extra?: Omit<MemoryAccessUser, "roleCode">) => Promise<Headers>;
  stepUp: (headers: Headers) => Promise<void>;
  send: (
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    headers: Headers,
    payload?: Record<string, unknown>,
  ) => Promise<RequestResult>;
}

type Headers = Record<string, string>;

export async function createAdminTestApp(): Promise<AdminTestApp> {
  const access = new MemoryAccessRepository();
  const admin = new MemoryAdminRepository(access);
  const keys = new MemoryApiKeyRepository();
  const base = await createRbacTestApp({
    fullApp: true,
    repository: access,
    overrides: [
      { token: ADMIN_REPOSITORY, value: admin },
      { token: TEAM_REPOSITORY, value: new MemoryTeamRepository(admin) },
      { token: API_KEY_REPOSITORY, value: keys },
      { token: AUTH_OPTIONS, value: { cookieSecure: true, scryptParams: FAST_SCRYPT, now: () => new Date() } },
    ],
  });

  const signIn: AdminTestApp["signIn"] = async (userId, roleCode, extra = {}) => {
    const headers = await base.addUser(userId, { roleCode, ...extra });
    admin.seedUser(userId, `${userId}@lutech.vn`, roleCode);
    return headers;
  };

  const stepUp: AdminTestApp["stepUp"] = async (headers) => {
    const sessionId = /adintel_session=([^;]+)/.exec(headers.cookie ?? "")?.[1];
    if (sessionId === undefined) throw new Error("no session cookie");
    await base.app.get<StepUpStore>(STEP_UP_STORE).grant(sessionId, new Date(Date.now() + STEP_UP_MINUTES * 60_000));
  };

  const send: AdminTestApp["send"] = (method, path, headers, payload) =>
    base.request(method, path, { headers, ...(payload === undefined ? {} : { payload }) });

  return { ...base, admin, keys, audit: base.app.get<MemoryAuditRepository>(AUDIT_REPOSITORY), signIn, stepUp, send };
}
