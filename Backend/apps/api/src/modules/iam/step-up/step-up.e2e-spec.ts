import { Controller, Get, HttpCode, Post, UseGuards } from "@nestjs/common";

import { RequireStepUp } from "./require-step-up";
import { SessionGuard } from "../auth/auth.guard";
import { cookieValue, createTestAuthApp } from "../auth/testing/test-app";
import { base32Decode, totpCode } from "../two-factor/totp";

import type { TestAuthApp } from "../auth/testing/test-app";

const EMAIL = "analyst@lutech.vn";
const PASSWORD = "correct horse battery staple";
const MINUTE = 60_000;

@Controller("sensitive")
@UseGuards(SessionGuard)
class SensitiveController {
  @Get("open")
  open(): { ok: true } {
    return { ok: true };
  }

  @Post("action")
  @HttpCode(200)
  @RequireStepUp()
  action(): { done: true } {
    return { done: true };
  }
}

describe("step-up", () => {
  let t: TestAuthApp;

  beforeEach(async () => {
    t = await createTestAuthApp({ controllers: [SensitiveController] });
    await t.addUser(EMAIL, PASSWORD);
  });

  afterEach(async () => {
    await t.app.close();
  });

  async function login(): Promise<{ cookies: Record<string, string>; csrf: string }> {
    const result = await t.call("POST", "/auth/login", { payload: { email: EMAIL, password: PASSWORD } });
    return {
      cookies: { adintel_session: cookieValue(result.setCookies, "adintel_session") ?? "" },
      csrf: cookieValue(result.setCookies, "adintel_csrf") ?? "",
    };
  }

  const stepUp = (who: Awaited<ReturnType<typeof login>>, payload: unknown) =>
    t.call("POST", "/auth/step-up", { cookies: who.cookies, csrf: who.csrf, payload });
  const action = (who: Awaited<ReturnType<typeof login>>) =>
    t.call("POST", "/sensitive/action", { cookies: who.cookies, csrf: who.csrf });

  it("answers 401 STEP_UP_REQUIRED on a protected route before step-up, and leaves other routes alone", async () => {
    const who = await login();
    expect(await action(who)).toMatchObject({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
    expect((await t.call("GET", "/sensitive/open", { cookies: who.cookies })).status).toBe(200);
  });

  it("answers 401 UNAUTHENTICATED, not STEP_UP_REQUIRED, without a session", async () => {
    expect(await t.call("POST", "/sensitive/action", { csrf: "x" })).toMatchObject({
      status: 401,
      body: { code: "UNAUTHENTICATED" },
    });
  });

  it("grants 10 minutes after a correct password and expires after that", async () => {
    const who = await login();
    const granted = await stepUp(who, { password: PASSWORD });
    const expected = new Date(t.clock.now() + 10 * MINUTE).toISOString();
    expect(granted).toMatchObject({ status: 200, body: { expires_at: expected } });
    expect(await action(who)).toMatchObject({ status: 200, body: { done: true } });

    t.clock.advance(10 * MINUTE - 1000);
    expect((await action(who)).status).toBe(200);
    t.clock.advance(2000);
    expect(await action(who)).toMatchObject({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
  });

  it("reports the grant in /auth/me until it expires", async () => {
    const who = await login();
    await stepUp(who, { password: PASSWORD });
    const expected = new Date(t.clock.now() + 10 * MINUTE).toISOString();
    expect(await t.call("GET", "/auth/me", { cookies: who.cookies })).toMatchObject({
      body: { user: { step_up_expires_at: expected } },
    });
    t.clock.advance(11 * MINUTE);
    expect(await t.call("GET", "/auth/me", { cookies: who.cookies })).toMatchObject({
      body: { user: { step_up_expires_at: null } },
    });
  });

  it("belongs to one session only", async () => {
    const first = await login();
    const second = await login();
    await stepUp(first, { password: PASSWORD });
    expect((await action(first)).status).toBe(200);
    expect((await action(second)).status).toBe(401);
  });

  it("rejects a wrong password with 400 and counts it toward the lockout", async () => {
    const who = await login();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(await stepUp(who, { password: "wrong" })).toMatchObject({
        status: 400,
        body: { code: "INVALID_CREDENTIALS", params: { field: "password" } },
      });
    }
    expect((await stepUp(who, { password: "wrong" })).status).toBe(423);
    expect((await stepUp(who, { password: PASSWORD })).status).toBe(423);
    expect((await action(who)).status).toBe(401);
  });

  it("validates the body: exactly one of password or totp_code", async () => {
    const who = await login();
    expect(await stepUp(who, {})).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
    expect(await stepUp(who, { password: PASSWORD, totp_code: "123456" })).toMatchObject({
      status: 400,
      body: { code: "VALIDATION_FAILED" },
    });
    expect(await stepUp(who, { totp_code: "12345" })).toMatchObject({
      status: 400,
      body: { code: "VALIDATION_FAILED" },
    });
  });

  it("accepts a TOTP code when 2FA is enabled and refuses it otherwise", async () => {
    const who = await login();
    expect(await stepUp(who, { totp_code: "123456" })).toMatchObject({
      status: 409,
      body: { code: "TWO_FACTOR_NOT_ENABLED" },
    });
    const setup = await t.call("POST", "/auth/2fa/setup", { cookies: who.cookies, csrf: who.csrf });
    const secret = base32Decode((setup.body as { secret: string }).secret) ?? Buffer.alloc(0);
    await t.call("POST", "/auth/2fa/verify", {
      cookies: who.cookies,
      csrf: who.csrf,
      payload: { code: totpCode(secret, t.clock.now()) },
    });
    t.clock.advance(30_000);

    expect(await stepUp(who, { totp_code: "000000" })).toMatchObject({
      status: 400,
      body: { code: "INVALID_TOTP_CODE", params: { field: "totp_code" } },
    });
    const code = totpCode(secret, t.clock.now());
    expect((await stepUp(who, { totp_code: code })).status).toBe(200);
    expect((await action(who)).status).toBe(200);
    expect(await stepUp(who, { totp_code: code })).toMatchObject({ status: 400, body: { code: "INVALID_TOTP_CODE" } });
  });

  it("requires a session and a csrf token", async () => {
    expect((await t.call("POST", "/auth/step-up", { csrf: "x", payload: { password: PASSWORD } })).status).toBe(401);
    const who = await login();
    expect(
      (await t.call("POST", "/auth/step-up", { cookies: who.cookies, payload: { password: PASSWORD } })).status,
    ).toBe(403);
  });
});
