import { createTestAuthApp } from "./testing/test-app";

import type { TestAuthApp } from "./testing/test-app";
import type { LoggerService } from "@nestjs/common";

const EMAIL = "analyst@lutech.vn";
const PASSWORD = "Sup3r-secret-old-passw0rd";
const NEW_PASSWORD = "Sup3r-secret-new-passw0rd";
const WRONG_PASSWORD = "Sup3r-secret-wrong-passw0rd";
const FORBIDDEN = [PASSWORD, NEW_PASSWORD, WRONG_PASSWORD];

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.message}\n${value.stack ?? ""}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

describe("passwords never reach the logs", () => {
  const captured: string[] = [];
  const capture = (...parts: unknown[]): void => {
    captured.push(parts.map(stringify).join(" "));
  };
  const logger: LoggerService = {
    log: capture,
    error: capture,
    warn: capture,
    debug: capture,
    verbose: capture,
    fatal: capture,
  };
  let t: TestAuthApp;
  let restore: () => void;

  beforeEach(async () => {
    captured.length = 0;
    const stdout = jest.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      capture(chunk);
      return true;
    });
    const stderr = jest.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      capture(chunk);
      return true;
    });
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(capture),
    );
    restore = (): void => {
      stdout.mockRestore();
      stderr.mockRestore();
      spies.forEach((spy) => {
        spy.mockRestore();
      });
    };
    t = await createTestAuthApp({ logger, fastifyLogStream: { write: capture } });
    await t.addUser(EMAIL, PASSWORD);
  });

  afterEach(async () => {
    restore();
    await t.app.close();
  });

  it("keeps passwords out of every log channel across login, lockout, password change and a server error", async () => {
    await t.call("POST", "/auth/login", { payload: { email: "nobody@lutech.vn", password: WRONG_PASSWORD } });
    await t.call("POST", "/auth/login", { payload: { email: EMAIL, password: WRONG_PASSWORD } });
    await t.call("POST", "/auth/login", { payload: { email: EMAIL, password: 12345 } });
    const ok = await t.call("POST", "/auth/login", { payload: { email: EMAIL, password: PASSWORD } });
    expect(ok.status).toBe(200);
    const sid = ok.setCookies[0]?.split(";")[0]?.split("=")[1] ?? "";
    const csrf = (ok.body as { csrf_token: string }).csrf_token;
    const changed = await t.call("POST", "/auth/password", {
      cookies: { adintel_session: sid },
      csrf,
      payload: { current_password: PASSWORD, new_password: NEW_PASSWORD },
    });
    expect(changed.status).toBe(204);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await t.call("POST", "/auth/login", { payload: { email: EMAIL, password: WRONG_PASSWORD } });
    }

    jest.spyOn(t.users, "findCredentialsByEmail").mockRejectedValueOnce(new Error("database unavailable"));
    const failed = await t.call("POST", "/auth/login", { payload: { email: EMAIL, password: PASSWORD } });
    expect(failed.status).toBe(500);

    const output = captured.join("\n");
    expect(output.length).toBeGreaterThan(0);
    expect(output).toMatch(/login succeeded/);
    expect(output).toMatch(/database unavailable/);
    for (const secret of FORBIDDEN) expect(output).not.toContain(secret);
    expect(output).not.toMatch(/scrypt\$/);
    expect(output).not.toContain(csrf);
    expect(output).not.toContain(sid);
  });
});
