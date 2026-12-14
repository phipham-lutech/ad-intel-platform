import { z } from "zod";

import { loadEnv, optionalEnv } from "./env";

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

describe("optionalEnv", () => {
  const schema = z.object({ KEY: optionalEnv(z.string().min(16)) });

  it("treats a blank value from an env file as unset", () => {
    expect(loadEnv(schema, { KEY: "" })).toEqual({});
  });

  it("still validates a value that is set", () => {
    expect(() => loadEnv(schema, { KEY: "short" })).toThrow(/KEY/);
    expect(loadEnv(schema, { KEY: "0123456789abcdef" })).toEqual({ KEY: "0123456789abcdef" });
  });
});
