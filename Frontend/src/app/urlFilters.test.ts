import { describe, expect, it } from "vitest";

import { parseListSearch, parseRowId } from "./urlFilters";

describe("parseListSearch", () => {
  it("keeps a known Label, the search text and an offered page size", () => {
    expect(parseListSearch({ label: "winner", q: "ASMR", size: "50" })).toEqual({
      label: "winner",
      q: "ASMR",
      size: 50,
    });
  });

  it("drops values the screens cannot serve", () => {
    expect(parseListSearch({ label: "best", q: "   ", size: "24" })).toEqual({});
  });

  it("cuts an over-long search text", () => {
    expect(parseListSearch({ q: "a".repeat(500) }).q).toHaveLength(120);
  });
});

describe("parseRowId", () => {
  it("accepts an id and rejects anything that could change the request path", () => {
    expect(parseRowId("7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01")).toBe("7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01");
    expect(parseRowId("../users")).toBeUndefined();
    expect(parseRowId(12)).toBeUndefined();
  });
});
