import { loadWorkersEnv } from "./env";

describe("loadWorkersEnv", () => {
  it("applies defaults", () => {
    expect(loadWorkersEnv({})).toEqual({ WORKERS_HEALTH_PORT: 3001 });
  });

  it("rejects a non-numeric port", () => {
    expect(() => loadWorkersEnv({ WORKERS_HEALTH_PORT: "abc" })).toThrow(/WORKERS_HEALTH_PORT/);
  });

  it("treats a blank METRICS_TOKEN as unset", () => {
    expect(loadWorkersEnv({ METRICS_TOKEN: "" })).toEqual({ WORKERS_HEALTH_PORT: 3001 });
  });
});
