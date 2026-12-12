import { describe, expect, it } from "vitest";

import { shouldUseMocks } from "./bootstrap";

const env = (overrides: Partial<ImportMetaEnv>): ImportMetaEnv => ({ ...import.meta.env, ...overrides });

describe("shouldUseMocks", () => {
  it("is on in development by default", () => {
    expect(shouldUseMocks(env({ DEV: true }))).toBe(true);
  });

  it("can be turned off in development with VITE_USE_MOCKS=false", () => {
    expect(shouldUseMocks(env({ DEV: true, VITE_USE_MOCKS: "false" }))).toBe(false);
  });

  it("is never on in a production build", () => {
    expect(shouldUseMocks(env({ DEV: false }))).toBe(false);
    expect(shouldUseMocks(env({ DEV: false, VITE_USE_MOCKS: "true" }))).toBe(false);
  });
});
