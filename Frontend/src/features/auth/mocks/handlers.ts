import { http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../../api/client";
import { ALL_KEYS, ROLE_IDS, seedRoles } from "../../settings/access/mocks/seed";

import type { Schemas } from "../../../api/client";
import type { HttpHandler } from "msw";

const ROOT = `*${API_BASE_PATH}`;
const STEP_UP_MS = 10 * 60_000;
export const MOCK_TOTP = "123456";
export const MOCK_RECOVERY = "k3c9-2mfa-x81q";
export const MOCK_PASSWORD = "adintel-demo-password";

const baseUser: Schemas["CurrentUser"] = {
  id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01",
  email: "minh.tran@lutech.vn",
  display_name: "Trần Minh",
  avatar: null,
  role_level: "member",
  roles: ["analyst"],
  permissions: ["overview.view", "campaigns.view", "creatives.view", "insights.view", "data_health.view"],
  app_scope: { all: true, app_ids: [] },
  step_up_expires_at: null,
  two_factor_enabled: false,
  two_factor_required: false,
};

const OPERATOR_EMAIL_PREFIX = "operator";
const OPERATOR_PERMISSIONS = seedRoles().find((role) => role.id === ROLE_IDS.operator)?.permissions ?? [];
const ADMIN_EMAIL_PREFIX = "admin";

interface MockState {
  signedIn: boolean;
  user: Schemas["CurrentUser"];
}

const initialState = (): MockState => ({ signedIn: true, user: { ...baseUser } });
let state = initialState();

export const resetAuthMock = (): void => {
  state = initialState();
};

export const signOutMock = (): void => {
  state = { ...state, signedIn: false };
};

export const setMockUser = (patch: Partial<Schemas["CurrentUser"]>): void => {
  state = { ...state, user: { ...state.user, ...patch } };
};

const error = (code: string, status: number) => HttpResponse.json({ code, params: {} }, { status });
const session = (): Schemas["Session"] => ({ csrf_token: "mock-csrf-token", user: state.user });
const recoveryCodes = (): string[] =>
  Array.from({ length: 10 }, (_, index) => `${MOCK_RECOVERY.slice(0, 5)}${String(index).padStart(2, "0")}ab-m2kc`);

interface LoginBody {
  email?: string;
  password?: string;
  totp_code?: string;
  recovery_code?: string;
}

const login = async (request: Request): Promise<Response> => {
  const body = (await request.json()) as LoginBody;
  const email = body.email ?? "";
  if (body.password === "locked") return error("ACCOUNT_LOCKED", 423);
  if (body.password !== MOCK_PASSWORD) return error("INVALID_CREDENTIALS", 401);
  const twoFactor = email.startsWith("2fa");
  if (twoFactor) {
    if (body.totp_code === undefined && body.recovery_code === undefined) return error("TWO_FACTOR_REQUIRED", 401);
    if (body.totp_code !== undefined && body.totp_code !== MOCK_TOTP) return error("INVALID_TOTP_CODE", 401);
    if (body.recovery_code !== undefined && body.recovery_code !== MOCK_RECOVERY) {
      return error("INVALID_RECOVERY_CODE", 401);
    }
  }
  state = {
    signedIn: true,
    user: {
      ...baseUser,
      ...(email.startsWith(OPERATOR_EMAIL_PREFIX) ? { roles: ["Operator"], permissions: OPERATOR_PERMISSIONS } : {}),
      ...(email.startsWith(ADMIN_EMAIL_PREFIX)
        ? { roles: ["System Admin"], permissions: ALL_KEYS, role_level: "system" as const }
        : {}),
      email,
      two_factor_enabled: twoFactor,
      two_factor_required: email.startsWith("forced"),
    },
  };
  return HttpResponse.json(session());
};

const stepUp = async (request: Request): Promise<Response> => {
  const body = (await request.json()) as { password?: string; totp_code?: string };
  if (body.totp_code !== undefined && body.totp_code !== MOCK_TOTP) return error("INVALID_TOTP_CODE", 401);
  if (body.totp_code === undefined && body.password !== MOCK_PASSWORD) return error("INVALID_CREDENTIALS", 401);
  const expires = new Date(Date.now() + STEP_UP_MS).toISOString();
  state = { ...state, user: { ...state.user, step_up_expires_at: expires } };
  return HttpResponse.json({ expires_at: expires });
};

const ENROLMENT_OPEN_PATHS = ["/auth/2fa/", "/auth/login", "/auth/logout"];

const enrolmentLocked = (request: Request): boolean => {
  if (!state.signedIn || state.user.two_factor_enabled || !state.user.two_factor_required) return false;
  const path = new URL(request.url).pathname.slice(API_BASE_PATH.length);
  return !ENROLMENT_OPEN_PATHS.some((open) => path.startsWith(open));
};

export const authHandlers: HttpHandler[] = [
  http.all(`${ROOT}/*`, ({ request }) => (enrolmentLocked(request) ? error("TWO_FACTOR_REQUIRED", 403) : undefined)),
  http.get(`${ROOT}/auth/me`, () => (state.signedIn ? HttpResponse.json(session()) : error("UNAUTHENTICATED", 401))),
  http.post(`${ROOT}/auth/login`, ({ request }) => login(request)),
  http.post(`${ROOT}/auth/logout`, () => {
    state = { ...state, signedIn: false };
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${ROOT}/auth/step-up`, ({ request }) => stepUp(request)),
  http.post(`${ROOT}/auth/password`, async ({ request }) => {
    const body = (await request.json()) as { current_password?: string; new_password?: string };
    if (body.current_password !== MOCK_PASSWORD) return error("CURRENT_PASSWORD_INVALID", 400);
    if (body.new_password === body.current_password) return error("PASSWORD_UNCHANGED", 400);
    return new HttpResponse(null, { status: 204 });
  }),
  http.put(`${ROOT}/auth/avatar`, async ({ request }) => {
    const body = (await request.json()) as { avatar: string | null };
    state = { ...state, user: { ...state.user, avatar: body.avatar } };
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${ROOT}/auth/2fa/setup`, () =>
    HttpResponse.json({
      secret: "JBSWY3DPEHPK3PXP",
      otpauth_url: `otpauth://totp/Ads%20Analytics:${encodeURIComponent(state.user.email)}?secret=JBSWY3DPEHPK3PXP`,
    }),
  ),
  http.post(`${ROOT}/auth/2fa/verify`, async ({ request }) => {
    const body = (await request.json()) as { code?: string };
    if (body.code !== MOCK_TOTP) return error("INVALID_TOTP_CODE", 400);
    state = { ...state, user: { ...state.user, two_factor_enabled: true } };
    return HttpResponse.json({ recovery_codes: recoveryCodes() });
  }),
  http.post(`${ROOT}/auth/2fa/disable`, async ({ request }) => {
    const body = (await request.json()) as { code?: string };
    if (body.code !== MOCK_TOTP) return error("INVALID_TOTP_CODE", 400);
    state = { ...state, user: { ...state.user, two_factor_enabled: false } };
    return new HttpResponse(null, { status: 204 });
  }),
];
