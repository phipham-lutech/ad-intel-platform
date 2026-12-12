import { describe, expect, it } from "vitest";

import { formatHookRate } from "./CreativeColumns";

describe("formatHookRate", () => {
  it("renders the API value as an already-scaled percent", () => {
    expect(formatHookRate("24.5000")).toBe("24.5%");
    expect(formatHookRate(7)).toBe("7.0%");
    expect(formatHookRate("100")).toBe("100.0%");
  });
});
