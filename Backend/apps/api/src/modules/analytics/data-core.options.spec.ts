import { dataCoreOptionsFromEnv } from "./data-core.options";

describe("dataCoreOptionsFromEnv", () => {
  it("leaves data-core unconfigured when DATA_CORE_URL is not set", () => {
    expect(dataCoreOptionsFromEnv({})).toEqual({ baseUrl: null, token: null, timeoutMs: 10_000 });
  });

  it("reads the url without a trailing slash, the internal token and the timeout", () => {
    expect(
      dataCoreOptionsFromEnv({
        DATA_CORE_URL: "http://data-core:8081/",
        DATA_CORE_INTERNAL_TOKEN: "secret",
        DATA_CORE_TIMEOUT_MS: "2500",
      }),
    ).toEqual({ baseUrl: "http://data-core:8081", token: "secret", timeoutMs: 2500 });
  });

  it("rejects a url that is not a url and a timeout that is too short", () => {
    expect(() => dataCoreOptionsFromEnv({ DATA_CORE_URL: "data-core" })).toThrow(/DATA_CORE_URL/);
    expect(() => dataCoreOptionsFromEnv({ DATA_CORE_TIMEOUT_MS: "5" })).toThrow(/DATA_CORE_TIMEOUT_MS/);
  });
});
