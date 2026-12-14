import { REDACTED, redactValue, scrubString, secretsFromEnv } from "./redact";

const BEARER = "Bearer abcdef1234567890SECRET";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk";

describe("scrubString", () => {
  it("masks bearer credentials and jwt-shaped strings", () => {
    const text = scrubString(`call failed with ${BEARER} and ${JWT}`);
    expect(text).not.toContain("abcdef1234567890SECRET");
    expect(text).not.toContain("eyJhbGci");
    expect(text).toContain(`Bearer ${REDACTED}`);
  });

  it("masks credential query and form parameters but keeps the rest", () => {
    const text = scrubString("GET /v1/ads?access_token=EAAB12345678&fields=id,name&client_secret=s3cr3tvalue");
    expect(text).toBe(`GET /v1/ads?access_token=${REDACTED}&fields=id,name&client_secret=${REDACTED}`);
  });

  it("masks json credential members embedded in a message", () => {
    const text = scrubString('response {"refresh_token":"r-abcdef123456","ok":true}');
    expect(text).toBe(`response {"refresh_token":"${REDACTED}","ok":true}`);
  });

  it("masks provider key shapes", () => {
    const text = scrubString(
      "keys sk-proj-abcdefghijklmnop1234 AIzaSyA1234567890abcdefghijk EAAGm0PX4ZCpsBA1234567890",
    );
    expect(text).toBe(`keys ${REDACTED} ${REDACTED} ${REDACTED}`);
  });

  it("leaves ordinary text alone", () => {
    expect(scrubString("pulled 120 rows for account act_1")).toBe("pulled 120 rows for account act_1");
  });
});

describe("redactValue", () => {
  it("masks sensitive keys at any depth and in any casing", () => {
    const value = redactValue({
      req: { headers: { Authorization: BEARER, cookie: "sid=1", "x-api-key": "k-12345678", accept: "json" } },
      credential: { accessToken: "tok-1234567890", clientSecret: "cs-1234567890" },
      list: [{ password: "hunter2hunter2" }],
      ok: "fine",
    });
    expect(value).toEqual({
      req: { headers: { Authorization: REDACTED, cookie: REDACTED, "x-api-key": REDACTED, accept: "json" } },
      credential: REDACTED,
      list: [{ password: REDACTED }],
      ok: "fine",
    });
  });

  it("keeps numeric and boolean members whose key only mentions tokens", () => {
    expect(redactValue({ inputTokens: 120, outputTokens: 30, token_valid: true })).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      token_valid: true,
    });
  });

  it("scrubs string leaves under harmless keys", () => {
    expect(redactValue({ msg: `retrying with ${BEARER}` })).toEqual({ msg: `retrying with Bearer ${REDACTED}` });
  });

  it("masks configured exact secrets wherever they appear", () => {
    const value = redactValue({ detail: "db password pw-very-long-secret leaked" }, ["pw-very-long-secret"]);
    expect(value).toEqual({ detail: `db password ${REDACTED} leaked` });
  });

  it("survives cycles and very deep values", () => {
    const loop: Record<string, unknown> = { name: "a" };
    loop.self = loop;
    expect(() => redactValue(loop)).not.toThrow();
    let deep: Record<string, unknown> = { token: "deep-token-123456" };
    for (let i = 0; i < 40; i += 1) deep = { next: deep };
    expect(JSON.stringify(redactValue(deep))).not.toContain("deep-token-123456");
  });
});

describe("secretsFromEnv", () => {
  it("collects values of credential-like and connection variables only", () => {
    const secrets = secretsFromEnv({
      API_PORT: "3000",
      R2_SECRET_ACCESS_KEY: "r2-secret-value",
      DATABASE_URL: "postgres://u:p@h/db",
      REDIS_URL: "redis://:pw@h:6379",
      META_ACCESS_TOKEN: "tok-123456789",
      EMPTY_TOKEN: "",
      UNSET_SECRET: undefined,
    });
    expect([...secrets].sort()).toEqual(
      ["postgres://u:p@h/db", "r2-secret-value", "redis://:pw@h:6379", "tok-123456789"].sort(),
    );
  });

  it("makes the logger-level scrub hide those values wherever they appear", () => {
    const secrets = secretsFromEnv({ SESSION_SECRET: "super-secret-value" });
    expect(scrubString("failed using super-secret-value on retry", secrets)).toBe(`failed using ${REDACTED} on retry`);
  });
});
