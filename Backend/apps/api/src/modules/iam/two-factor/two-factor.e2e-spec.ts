import { hashRecoveryCode } from "./recovery-codes";
import { openSecret } from "./secret-box";
import { base32Decode, totpCode } from "./totp";
import { cookieValue, createTestAuthApp, TEST_ENCRYPTION_KEY } from "../auth/testing/test-app";

import type { TestAuthApp } from "../auth/testing/test-app";

const EMAIL = "analyst@lutech.vn";
const PASSWORD = "correct horse battery staple";
const STEP_MS = 30_000;
const MINUTE = 60_000;

interface Signed {
  cookies: Record<string, string>;
  csrf: string;
}

describe("two-factor endpoints", () => {
  let t: TestAuthApp;
  let userId: string;

  beforeEach(async () => {
    t = await createTestAuthApp();
    userId = await t.addUser(EMAIL, PASSWORD);
  });

  afterEach(async () => {
    await t.app.close();
  });

  async function login(
    extra: Record<string, unknown> = {},
    email = EMAIL,
  ): Promise<Signed & { status: number; body: unknown }> {
    const result = await t.call("POST", "/auth/login", { payload: { email, password: PASSWORD, ...extra } });
    return {
      status: result.status,
      body: result.body,
      cookies: { adintel_session: cookieValue(result.setCookies, "adintel_session") ?? "" },
      csrf: cookieValue(result.setCookies, "adintel_csrf") ?? "",
    };
  }

  const post = (who: Signed, path: string, payload?: unknown) =>
    t.call("POST", path, { cookies: who.cookies, csrf: who.csrf, ...(payload === undefined ? {} : { payload }) });

  async function enable(who: Signed): Promise<{ secret: Buffer; codes: string[] }> {
    const setup = await post(who, "/auth/2fa/setup");
    const secret = base32Decode((setup.body as { secret: string }).secret) ?? Buffer.alloc(0);
    const verify = await post(who, "/auth/2fa/verify", { code: totpCode(secret, t.clock.now()) });
    expect(verify.status).toBe(200);
    t.clock.advance(STEP_MS);
    return { secret, codes: (verify.body as { recovery_codes: string[] }).recovery_codes };
  }

  describe("POST /auth/2fa/setup", () => {
    it("requires a session and a csrf token", async () => {
      expect((await t.call("POST", "/auth/2fa/setup", { csrf: "x" })).status).toBe(401);
      const who = await login();
      expect((await t.call("POST", "/auth/2fa/setup", { cookies: who.cookies })).body).toEqual({
        code: "CSRF_INVALID",
      });
    });

    it("returns the secret and an otpauth url, and stores only the encrypted secret", async () => {
      const who = await login();
      const result = await post(who, "/auth/2fa/setup");
      expect(result.status).toBe(200);
      const body = result.body as { secret: string; otpauth_url: string };
      expect(body.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(body.otpauth_url).toContain(`secret=${body.secret}`);
      expect(body.otpauth_url).toContain("Ads%20Analytics:analyst%40lutech.vn");

      const user = t.users.users.get(userId);
      expect(user?.totpEnabled).toBe(false);
      expect(user?.totpSecretEnc).not.toContain(body.secret);
      const stored = openSecret(TEST_ENCRYPTION_KEY, userId, user?.totpSecretEnc ?? "");
      expect(stored?.equals(base32Decode(body.secret) ?? Buffer.alloc(0))).toBe(true);
    });

    it("answers 409 once 2FA is enabled", async () => {
      const who = await login();
      await enable(who);
      expect(await post(who, "/auth/2fa/setup")).toMatchObject({
        status: 409,
        body: { code: "TWO_FACTOR_ALREADY_ENABLED" },
      });
    });

    it("answers 503 TWO_FACTOR_UNAVAILABLE when no encryption key is configured", async () => {
      await t.app.close();
      t = await createTestAuthApp({ encryptionKey: null });
      await t.addUser(EMAIL, PASSWORD);
      const who = await login();
      expect(await post(who, "/auth/2fa/setup")).toMatchObject({
        status: 503,
        body: { code: "TWO_FACTOR_UNAVAILABLE" },
      });
    });
  });

  describe("POST /auth/2fa/verify", () => {
    it("needs a pending setup", async () => {
      const who = await login();
      expect(await post(who, "/auth/2fa/verify", { code: "123456" })).toMatchObject({
        status: 409,
        body: { code: "TWO_FACTOR_SETUP_REQUIRED" },
      });
    });

    it("rejects a wrong code and a malformed one without enabling 2FA", async () => {
      const who = await login();
      const setup = await post(who, "/auth/2fa/setup");
      const secret = base32Decode((setup.body as { secret: string }).secret) ?? Buffer.alloc(0);
      const wrong = totpCode(secret, t.clock.now() + 5 * MINUTE);
      expect(await post(who, "/auth/2fa/verify", { code: wrong })).toMatchObject({
        status: 400,
        body: { code: "INVALID_TOTP_CODE", params: { field: "code" } },
      });
      expect(await post(who, "/auth/2fa/verify", { code: "12ab56" })).toMatchObject({
        status: 400,
        body: { code: "VALIDATION_FAILED" },
      });
      expect(t.users.users.get(userId)?.totpEnabled).toBe(false);
    });

    it("enables 2FA and returns 10 recovery codes that are stored only as hashes", async () => {
      const who = await login();
      const { codes } = await enable(who);
      expect(codes).toHaveLength(10);
      const user = t.users.users.get(userId);
      expect(user?.totpEnabled).toBe(true);
      expect(user?.recoveryHashes).toEqual(codes.map(hashRecoveryCode));
      expect(JSON.stringify(user?.recoveryHashes)).not.toContain(codes[0]);
      const me = await t.call("GET", "/auth/me", { cookies: who.cookies });
      expect(me.body).toMatchObject({ user: { two_factor_enabled: true } });
    });

    it("locks the account after repeated wrong codes", async () => {
      const who = await login();
      await post(who, "/auth/2fa/setup");
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        expect((await post(who, "/auth/2fa/verify", { code: "000000" })).status).toBe(400);
      }
      expect(await post(who, "/auth/2fa/verify", { code: "000000" })).toMatchObject({
        status: 423,
        body: { code: "ACCOUNT_LOCKED" },
      });
    });
  });

  describe("login with a second factor", () => {
    let secret: Buffer;
    let codes: string[];

    beforeEach(async () => {
      ({ secret, codes } = await enable(await login()));
    });

    it("asks for the second factor when the password alone is correct", async () => {
      expect(await login()).toMatchObject({ status: 401, body: { code: "TWO_FACTOR_REQUIRED" } });
    });

    it("signs in with a valid code and rejects a wrong one with 401 INVALID_TOTP_CODE", async () => {
      const wrong = await login({ totp_code: "000000" });
      expect(wrong).toMatchObject({ status: 401, body: { code: "INVALID_TOTP_CODE" } });
      expect(wrong.cookies.adintel_session).toBe("");
      const good = await login({ totp_code: totpCode(secret, t.clock.now()) });
      expect(good.status).toBe(200);
      expect(good.cookies.adintel_session).not.toBe("");
      expect(good.body).toMatchObject({ user: { two_factor_enabled: true } });
    });

    it("refuses to accept the same code twice", async () => {
      const code = totpCode(secret, t.clock.now());
      expect((await login({ totp_code: code })).status).toBe(200);
      expect(await login({ totp_code: code })).toMatchObject({ status: 401, body: { code: "INVALID_TOTP_CODE" } });
      t.clock.advance(STEP_MS);
      expect((await login({ totp_code: totpCode(secret, t.clock.now()) })).status).toBe(200);
    });

    it("accepts a recovery code exactly once, ignoring case and separators", async () => {
      const code = codes[0] ?? "";
      expect((await login({ recovery_code: code.toUpperCase() })).status).toBe(200);
      expect(t.users.users.get(userId)?.recoveryHashes).toHaveLength(9);
      expect(await login({ recovery_code: code })).toMatchObject({
        status: 401,
        body: { code: "INVALID_RECOVERY_CODE" },
      });
      expect((await login({ recovery_code: codes[1]?.replaceAll("-", " ") })).status).toBe(200);
    });

    it("consumes a recovery code only once when it is used in parallel", async () => {
      const code = codes[2] ?? "";
      const results = await Promise.all(Array.from({ length: 5 }, () => login({ recovery_code: code })));
      expect(results.filter((result) => result.status === 200)).toHaveLength(1);
    });

    it("blocks code guessing even when password-only logins keep resetting the password lockout", async () => {
      for (let round = 1; round <= 3; round += 1) {
        expect((await login()).status).toBe(401);
        for (let attempt = 1; attempt <= 3; attempt += 1) await login({ totp_code: "000000" });
      }
      const blocked = await login({ totp_code: totpCode(secret, t.clock.now()) });
      expect(blocked).toMatchObject({ status: 423, body: { code: "ACCOUNT_LOCKED" } });
      t.clock.advance(15 * MINUTE + 1000);
      expect((await login({ totp_code: totpCode(secret, t.clock.now()) })).status).toBe(200);
    });
  });

  describe("POST /auth/2fa/disable", () => {
    it("is refused with 409 when 2FA is not enabled", async () => {
      const who = await login();
      expect(await post(who, "/auth/2fa/disable", { code: "123456" })).toMatchObject({
        status: 409,
        body: { code: "TWO_FACTOR_NOT_ENABLED" },
      });
    });

    it("needs a valid code, then removes the secret and recovery codes", async () => {
      const who = await login();
      const { secret } = await enable(who);
      const session = await login({ totp_code: totpCode(secret, t.clock.now()) });
      t.clock.advance(STEP_MS);
      expect(await post(session, "/auth/2fa/disable", { code: "000000" })).toMatchObject({
        status: 400,
        body: { code: "INVALID_TOTP_CODE" },
      });
      expect((await post(session, "/auth/2fa/disable", { code: totpCode(secret, t.clock.now()) })).status).toBe(204);
      expect(t.users.users.get(userId)).toMatchObject({ totpEnabled: false, totpSecretEnc: null, recoveryHashes: [] });
      expect((await login()).status).toBe(200);
    });

    it("is refused while the role or the system requires 2FA", async () => {
      const who = await login();
      const { secret } = await enable(who);
      t.users.require2faAll = true;
      expect(await post(who, "/auth/2fa/disable", { code: totpCode(secret, t.clock.now()) })).toMatchObject({
        status: 403,
        body: { code: "TWO_FACTOR_CANNOT_DISABLE" },
      });
      expect(t.users.users.get(userId)?.totpEnabled).toBe(true);
    });
  });

  describe("mandatory 2FA", () => {
    const cases: [string, () => void][] = [
      ["the system flag require_2fa_all", () => void (t.users.require2faAll = true)],
      [
        "the role flag require_2fa",
        () => void Object.assign(t.users.users.get(userId) ?? {}, { roleRequires2fa: true }),
      ],
    ];

    it.each(cases)("limits a user without 2FA to /auth/2fa/* when %s is on", async (_name, turnOn) => {
      const who = await login();
      expect((await post(who, "/auth/step-up", { password: PASSWORD })).status).toBe(200);
      turnOn();

      expect(
        await post(who, "/auth/password", { current_password: PASSWORD, new_password: "x".repeat(14) }),
      ).toMatchObject({
        status: 403,
        body: { code: "TWO_FACTOR_REQUIRED" },
      });
      expect(await post(who, "/auth/step-up", { password: PASSWORD })).toMatchObject({
        status: 403,
        body: { code: "TWO_FACTOR_REQUIRED" },
      });
      expect(await t.call("GET", "/auth/me", { cookies: who.cookies })).toMatchObject({
        status: 200,
        body: { user: { two_factor_required: true, two_factor_enabled: false } },
      });
      expect((await post(who, "/auth/2fa/setup")).status).toBe(200);
      await enable(who);
      expect(await post(who, "/auth/step-up", { password: PASSWORD })).toMatchObject({ status: 200 });
    });

    it("lets the user sign in and sign out, and leaves anonymous requests to answer 401", async () => {
      t.users.require2faAll = true;
      const who = await login();
      expect(who.status).toBe(200);
      expect((await t.call("POST", "/auth/password", { csrf: "x", payload: {} })).status).toBe(401);
      expect((await post(who, "/auth/logout")).status).toBe(204);
    });

    it("does not restrict users who already enabled 2FA", async () => {
      const who = await login();
      await enable(who);
      t.users.require2faAll = true;
      expect(await post(who, "/auth/step-up", { password: PASSWORD })).toMatchObject({ status: 200 });
    });
  });
});
