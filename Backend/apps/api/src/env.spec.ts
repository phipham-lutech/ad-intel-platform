import { loadApiEnv } from "./env";

describe("loadApiEnv", () => {
  it("applies defaults", () => {
    expect(loadApiEnv({})).toEqual({ API_HOST: "0.0.0.0", API_PORT: 3000 });
  });

  it("rejects an out-of-range port", () => {
    expect(() => loadApiEnv({ API_PORT: "70000" })).toThrow(/API_PORT/);
  });
});
