import { loadApiEnv } from "./env";

describe("loadApiEnv", () => {
  it("applies defaults", () => {
    expect(loadApiEnv({})).toEqual({
      API_HOST: "0.0.0.0",
      API_PORT: 3000,
      COOKIE_SECURE: true,
      DATA_CORE_TIMEOUT_MS: 10_000,
    });
  });

  it("rejects an out-of-range port", () => {
    expect(() => loadApiEnv({ API_PORT: "70000" })).toThrow(/API_PORT/);
  });

  it("reads the connection urls and the cookie secure flag", () => {
    const env = loadApiEnv({ DATABASE_URL: "postgres://x", REDIS_URL: "redis://y", COOKIE_SECURE: "false" });
    expect(env).toMatchObject({ DATABASE_URL: "postgres://x", REDIS_URL: "redis://y", COOKIE_SECURE: false });
  });
});
