import { cookieValue, createTestAuthApp } from "./testing/test-app";

import type { TestAuthApp } from "./testing/test-app";

const EMAIL = "analyst@lutech.vn";
const PASSWORD = "correct horse battery staple";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("auth endpoints", () => {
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
    password = PASSWORD,
    email = EMAIL,
  ): Promise<{ status: number; body: unknown; sid: string; csrf: string }> {
    const result = await t.call("POST", "/auth/login", { payload: { email, password } });
    return {
      status: result.status,
      body: result.body,
      sid: cookieValue(result.setCookies, "adintel_session") ?? "",
      csrf: cookieValue(result.setCookies, "adintel_csrf") ?? "",
    };
  }

  describe("POST /auth/login", () => {
    it("returns the session, sets an HttpOnly session cookie and a readable csrf cookie", async () => {
      const result = await t.call("POST", "/auth/login", {
        payload: { email: "Analyst@Lutech.vn ", password: PASSWORD },
      });
      expect(result.status).toBe(200);
      const body = result.body as { user: { id: string; email: string; roles: string[] }; csrf_token: string };
      expect(body.user).toMatchObject({ id: userId, email: EMAIL, roles: ["analyst"], step_up_expires_at: null });
      expect(JSON.stringify(body)).not.toMatch(/scrypt|password/i);

      const session = result.setCookies.find((cookie) => cookie.startsWith("adintel_session="));
      const csrf = result.setCookies.find((cookie) => cookie.startsWith("adintel_csrf="));
      expect(session).toMatch(/HttpOnly/);
      expect(session).toMatch(/SameSite=Lax/);
      expect(session).toMatch(/Secure/);
      expect(csrf).not.toMatch(/HttpOnly/);
      expect(cookieValue(result.setCookies, "adintel_csrf")).toBe(body.csrf_token);
      expect(t.users.users.get(userId)?.lastLoginAt).not.toBeNull();
    });

    it("answers a wrong password and an unknown email with the same 401", async () => {
      const wrong = await login("not the password");
      const unknown = await login(PASSWORD, "nobody@lutech.vn");
      expect(wrong.status).toBe(401);
      expect(wrong.body).toEqual({ code: "INVALID_CREDENTIALS" });
      expect(unknown.status).toBe(401);
      expect(unknown.body).toEqual(wrong.body);
      expect(wrong.sid).toBe("");
    });

    it("rejects a malformed body with VALIDATION_FAILED", async () => {
      const missing = await t.call("POST", "/auth/login", { payload: { email: EMAIL } });
      const badEmail = await t.call("POST", "/auth/login", { payload: { email: "nope", password: "x" } });
      const empty = await t.call("POST", "/auth/login", {});
      expect(missing).toMatchObject({
        status: 400,
        body: { code: "VALIDATION_FAILED", params: { field: "password" } },
      });
      expect(badEmail).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "email" } } });
      expect(empty).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
    });

    it("locks the account with 423 ACCOUNT_LOCKED on the 5th wrong password and keeps it locked", async () => {
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        expect((await login("wrong")).status).toBe(401);
      }
      const fifth = await login("wrong");
      expect(fifth.status).toBe(423);
      expect(fifth.body).toMatchObject({ code: "ACCOUNT_LOCKED" });
      const lockedUntil = (fifth.body as { params: { locked_until: string } }).params.locked_until;
      expect(Date.parse(lockedUntil)).toBe(t.clock.now() + 15 * MINUTE);

      const correct = await login();
      expect(correct.status).toBe(423);
      expect(correct.sid).toBe("");
      t.clock.advance(14 * MINUTE);
      expect((await login()).status).toBe(423);
    });

    it("verifies at most 5 passwords in a parallel burst and keeps the lock for a late correct one", async () => {
      const guesses = [...Array.from({ length: 29 }, () => "wrong"), PASSWORD];
      const results = await Promise.all(guesses.map((guess) => login(guess)));
      const verified = results.filter((result) => result.status !== 423);
      expect(verified.length).toBeLessThanOrEqual(5);
      expect(results.at(-1)).toMatchObject({ status: 423, sid: "" });
      expect(t.users.users.get(userId)?.lockedUntil).not.toBeNull();
      expect((await login()).status).toBe(423);
    });

    it("does not clear a lock set by a parallel failure when the correct password is verified", async () => {
      for (let attempt = 1; attempt <= 3; attempt += 1) await login("wrong");
      const [wrongA, wrongB, correct] = await Promise.all([login("wrong"), login("wrong"), login()]);
      expect([wrongA.status, wrongB.status]).toContain(423);
      expect(correct.status).toBe(423);
      expect(t.users.users.get(userId)?.lockedUntil).not.toBeNull();
    });

    it("does not count a correct password of a 2FA account toward the lock", async () => {
      const totpId = await t.addUser("totp@lutech.vn", PASSWORD, { totpEnabled: true });
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        expect((await login(PASSWORD, "totp@lutech.vn")).body).toEqual({ code: "TWO_FACTOR_REQUIRED" });
      }
      expect(t.users.users.get(totpId)).toMatchObject({ failedCount: 0, lockedUntil: null });
    });

    it("lets the user in again after 15 minutes and resets the counter", async () => {
      for (let attempt = 1; attempt <= 5; attempt += 1) await login("wrong");
      t.clock.advance(15 * MINUTE + 1000);
      expect((await login()).status).toBe(200);
      expect(t.users.users.get(userId)).toMatchObject({ failedCount: 0, lockedUntil: null });
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        expect((await login("wrong")).status).toBe(401);
      }
    });

    it("starts a new lock window when the first attempt after expiry is wrong", async () => {
      for (let attempt = 1; attempt <= 5; attempt += 1) await login("wrong");
      t.clock.advance(15 * MINUTE + 1000);
      expect((await login("wrong")).status).toBe(401);
      expect(t.users.users.get(userId)?.failedCount).toBe(1);
    });

    it("resets the failure counter after a successful login", async () => {
      for (let attempt = 1; attempt <= 4; attempt += 1) await login("wrong");
      expect((await login()).status).toBe(200);
      expect((await login("wrong")).status).toBe(401);
      expect(t.users.users.get(userId)?.failedCount).toBe(1);
    });

    it("rejects a disabled account without a session", async () => {
      await t.addUser("off@lutech.vn", PASSWORD, { status: "disabled" });
      const result = await login(PASSWORD, "off@lutech.vn");
      expect(result).toMatchObject({ status: 401, body: { code: "INVALID_CREDENTIALS" }, sid: "" });
    });

    it("refuses password-only login when 2FA is enabled until the second factor is implemented", async () => {
      await t.addUser("totp@lutech.vn", PASSWORD, { totpEnabled: true });
      const result = await login(PASSWORD, "totp@lutech.vn");
      expect(result).toMatchObject({ status: 401, body: { code: "TWO_FACTOR_REQUIRED" }, sid: "" });
      expect(t.sessions.size()).toBe(0);
    });

    it("issues a fresh session id and destroys the one sent with the request", async () => {
      const first = await login();
      const second = await t.call("POST", "/auth/login", {
        payload: { email: EMAIL, password: PASSWORD },
        cookies: { adintel_session: first.sid },
      });
      const secondSid = cookieValue(second.setCookies, "adintel_session");
      expect(secondSid).toBeDefined();
      expect(secondSid).not.toBe(first.sid);
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: first.sid } })).status).toBe(401);
    });
  });

  describe("GET /auth/me", () => {
    it("returns 401 UNAUTHENTICATED without a session and with an unknown one", async () => {
      expect(await t.call("GET", "/auth/me")).toMatchObject({ status: 401, body: { code: "UNAUTHENTICATED" } });
      const forged = await t.call("GET", "/auth/me", { cookies: { adintel_session: "forged" } });
      expect(forged.status).toBe(401);
    });

    it("returns the current user and the csrf token of the session", async () => {
      const { sid, csrf } = await login();
      const result = await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ user: { id: userId, permissions: ["overview.view"] }, csrf_token: csrf });
    });

    it("drops the session when the user was disabled meanwhile", async () => {
      const { sid } = await login();
      const user = t.users.users.get(userId);
      if (user) user.status = "disabled";
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(401);
      expect(t.sessions.size()).toBe(0);
    });
  });

  describe("session lifetime", () => {
    it("expires after 12 hours without activity", async () => {
      const { sid } = await login();
      t.clock.advance(12 * HOUR + 1000);
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(401);
    });

    it("stays alive while the user is active inside the 12 hour window", async () => {
      const { sid } = await login();
      for (let step = 0; step < 4; step += 1) {
        t.clock.advance(11 * HOUR);
        expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(200);
      }
      t.clock.advance(12 * HOUR + 1000);
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(401);
    });
  });

  describe("csrf protection", () => {
    it("rejects a write request without the csrf header with 403", async () => {
      const { sid } = await login();
      const logout = await t.call("POST", "/auth/logout", { cookies: { adintel_session: sid } });
      const password = await t.call("POST", "/auth/password", {
        cookies: { adintel_session: sid },
        payload: { current_password: PASSWORD, new_password: "a much longer new password" },
      });
      expect(logout).toMatchObject({ status: 403, body: { code: "CSRF_INVALID" } });
      expect(password).toMatchObject({ status: 403, body: { code: "CSRF_INVALID" } });
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(200);
    });

    it("rejects a csrf header that differs from the session token even if the csrf cookie matches it", async () => {
      const { sid } = await login();
      const other = await login();
      const result = await t.call("POST", "/auth/logout", {
        cookies: { adintel_session: sid, adintel_csrf: other.csrf },
        csrf: other.csrf,
      });
      expect(result).toMatchObject({ status: 403, body: { code: "CSRF_INVALID" } });
    });

    it("does not require the csrf header on GET", async () => {
      const { sid } = await login();
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(200);
    });
  });

  describe("POST /auth/logout", () => {
    it("destroys the session and clears both cookies", async () => {
      const { sid, csrf } = await login();
      const result = await t.call("POST", "/auth/logout", { cookies: { adintel_session: sid }, csrf });
      expect(result.status).toBe(204);
      expect(result.setCookies.every((cookie) => cookie.includes("Max-Age=0"))).toBe(true);
      expect(result.setCookies).toHaveLength(2);
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: sid } })).status).toBe(401);
    });

    it("answers 401 without a session", async () => {
      const result = await t.call("POST", "/auth/logout", { csrf: "anything" });
      expect(result).toMatchObject({ status: 401, body: { code: "UNAUTHENTICATED" } });
    });
  });

  describe("PUT /auth/avatar", () => {
    it("stores the chosen avatar and goes back to initials with null", async () => {
      const { sid, csrf } = await login();
      const cookies = { adintel_session: sid };
      const me = (): ReturnType<TestAuthApp["call"]> => t.call("GET", "/auth/me", { cookies });
      expect((await me()).body).toMatchObject({ user: { avatar: null } });
      for (const avatar of ["animal-fox", null]) {
        expect((await t.call("PUT", "/auth/avatar", { cookies, csrf, payload: { avatar } })).status).toBe(204);
        expect((await me()).body).toMatchObject({ user: { avatar } });
      }
    });

    it("rejects an unknown id, a missing field and a request without csrf", async () => {
      const { sid, csrf } = await login();
      const cookies = { adintel_session: sid };
      for (const payload of [{ avatar: "../../etc/passwd" }, {}]) {
        expect(await t.call("PUT", "/auth/avatar", { cookies, csrf, payload })).toMatchObject({
          status: 400,
          body: { code: "VALIDATION_FAILED", params: { field: "avatar" } },
        });
      }
      const payload = { avatar: "animal-fox" };
      expect((await t.call("PUT", "/auth/avatar", { cookies, payload })).status).toBe(403);
      expect((await t.call("PUT", "/auth/avatar", { csrf, payload })).status).toBe(401);
      expect(t.users.users.get(userId)?.avatar).toBeNull();
    });
  });

  describe("POST /auth/password", () => {
    const NEW_PASSWORD = "a much longer new password";

    it("changes the password, keeps this session and revokes the others", async () => {
      const mine = await login();
      const other = await login();
      const result = await t.call("POST", "/auth/password", {
        cookies: { adintel_session: mine.sid },
        csrf: mine.csrf,
        payload: { current_password: PASSWORD, new_password: NEW_PASSWORD },
      });
      expect(result.status).toBe(204);
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: mine.sid } })).status).toBe(200);
      expect((await t.call("GET", "/auth/me", { cookies: { adintel_session: other.sid } })).status).toBe(401);
      expect((await login(PASSWORD)).status).toBe(401);
      expect((await login(NEW_PASSWORD)).status).toBe(200);
      expect(t.users.users.get(userId)?.passwordChangedAt).not.toBeNull();
      expect(t.users.users.get(userId)?.passwordHash).toMatch(/^scrypt\$/);
    });

    it("rejects a wrong current password with 400 and counts it toward the lock", async () => {
      const { sid, csrf } = await login();
      const send = (current: string): ReturnType<TestAuthApp["call"]> =>
        t.call("POST", "/auth/password", {
          cookies: { adintel_session: sid },
          csrf,
          payload: { current_password: current, new_password: NEW_PASSWORD },
        });
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        expect(await send("wrong")).toMatchObject({ status: 400, body: { code: "CURRENT_PASSWORD_INVALID" } });
      }
      expect(await send("wrong")).toMatchObject({ status: 423, body: { code: "ACCOUNT_LOCKED" } });
      expect((await send(PASSWORD)).status).toBe(423);
    });

    it("rejects a short or unchanged new password", async () => {
      const { sid, csrf } = await login();
      const send = (payload: unknown): ReturnType<TestAuthApp["call"]> =>
        t.call("POST", "/auth/password", { cookies: { adintel_session: sid }, csrf, payload });
      expect(await send({ current_password: PASSWORD, new_password: "short" })).toMatchObject({
        status: 400,
        body: { code: "VALIDATION_FAILED", params: { field: "new_password" } },
      });
      expect(await send({ current_password: PASSWORD, new_password: PASSWORD })).toMatchObject({
        status: 400,
        body: { code: "PASSWORD_UNCHANGED" },
      });
    });
  });
});
