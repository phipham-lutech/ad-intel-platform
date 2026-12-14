import { createAdminTestApp } from "./testing/admin-test-app";

import type { AdminTestApp } from "./testing/admin-test-app";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OPERATOR = "00000000-0000-4000-8000-000000000004";

const VALID = { require_2fa_all: true, session_idle_minutes: 240, lockout_attempts: 3, lockout_minutes: 30 };

describe("security settings API", () => {
  let t: AdminTestApp;
  let admin: Record<string, string>;
  let operator: Record<string, string>;

  beforeEach(async () => {
    t = await createAdminTestApp();
    admin = await t.signIn(ADMIN, "admin");
    operator = await t.signIn(OPERATOR, "operator");
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("reads the current settings", async () => {
    expect(await t.send("GET", "/settings/security", admin)).toEqual({
      status: 200,
      body: { require_2fa_all: false, session_idle_minutes: 720, lockout_attempts: 5, lockout_minutes: 15 },
    });
  });

  it("refuses a save without step-up with 401 STEP_UP_REQUIRED and keeps the old values", async () => {
    const result = await t.send("PUT", "/settings/security", admin, VALID);
    expect(result).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
    expect(t.admin.settings.require2faAll).toBe(false);
  });

  it("saves after step-up and records before and after", async () => {
    await t.stepUp(admin);
    const result = await t.send("PUT", "/settings/security", admin, VALID);
    expect(result).toEqual({ status: 200, body: VALID });
    expect(t.admin.settings).toEqual({
      require2faAll: true,
      sessionIdleMinutes: 240,
      lockoutAttempts: 3,
      lockoutMinutes: 30,
    });
    expect(t.audit.entries[0]).toMatchObject({
      action: "PUT /api/v1/settings/security",
      entityType: "security",
      permission: "security.manage",
      before: { require_2fa_all: false, lockout_attempts: 5 },
      after: VALID,
    });
  });

  it.each([
    ["lockout_attempts", 0],
    ["lockout_minutes", 5000],
    ["session_idle_minutes", 1],
    ["require_2fa_all", "yes"],
  ])("rejects an invalid %s with 400 VALIDATION_FAILED", async (field, value) => {
    await t.stepUp(admin);
    const result = await t.send("PUT", "/settings/security", admin, { ...VALID, [field]: value });
    expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
  });

  it("needs security.manage to read or save", async () => {
    await t.stepUp(operator);
    expect((await t.send("GET", "/settings/security", operator)).status).toBe(403);
    expect((await t.send("PUT", "/settings/security", operator, VALID)).status).toBe(403);
  });
});
