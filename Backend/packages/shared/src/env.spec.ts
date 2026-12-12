import { z } from "zod";

import { loadEnv } from "./env";

describe("loadEnv", () => {
  it("lists every missing variable", () => {
    expect(() => loadEnv(z.object({ DATABASE_URL: z.string(), REDIS_URL: z.string() }), {})).toThrow(
      /DATABASE_URL.*REDIS_URL/s,
    );
  });

  it("returns parsed values", () => {
    expect(loadEnv(z.object({ PORT: z.coerce.number() }), { PORT: "3000" })).toEqual({ PORT: 3000 });
  });

  it("applies schema defaults", () => {
    expect(loadEnv(z.object({ PORT: z.coerce.number().default(3000) }), {})).toEqual({ PORT: 3000 });
  });

  it("reports invalid values with the variable name", () => {
    expect(() => loadEnv(z.object({ PORT: z.coerce.number().int() }), { PORT: "abc" })).toThrow(/PORT/);
  });

  it("reads process.env when no source is given", () => {
    process.env.ADINTEL_ENV_PROBE = "yes";
    try {
      expect(loadEnv(z.object({ ADINTEL_ENV_PROBE: z.string() }))).toEqual({ ADINTEL_ENV_PROBE: "yes" });
    } finally {
      delete process.env.ADINTEL_ENV_PROBE;
    }
  });
});
