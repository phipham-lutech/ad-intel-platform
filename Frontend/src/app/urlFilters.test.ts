import { describe, expect, it } from "vitest";

import { DEFAULT_FILTERS } from "../components/filters";

import { defaultRangeFor, nextFilterSearch, parseListSearch, parseRowId } from "./urlFilters";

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

describe("defaultRangeFor", () => {
  it.each([
    ["/campaigns", "14d"],
    ["/campaigns/c1", "14d"],
    ["/creatives", "14d"],
    ["/creatives/c1", "14d"],
    ["/", "30d"],
    ["/insights", "30d"],
    ["/campaigns-old", "30d"],
  ])("opens %s on %s", (path, range) => {
    expect(defaultRangeFor(path)).toBe(range);
  });
});

describe("nextFilterSearch", () => {
  const listing = { ...DEFAULT_FILTERS, range: "14d", os: "ios" } as const;

  it("leaves the page default out while the User has not picked a range", () => {
    expect(nextFilterSearch({}, listing, "14d")).toMatchObject({ os: "ios", range: undefined });
  });

  it("keeps a picked range even when it equals the page default", () => {
    expect(nextFilterSearch({ range: "14d" }, listing, "14d")).toMatchObject({ range: "14d" });
    expect(nextFilterSearch({ from: "2026-11-01", to: "2026-11-30" }, listing, "14d")).toMatchObject({ range: "14d" });
  });
});

describe("parseRowId", () => {
  it("accepts an id and rejects anything that could change the request path", () => {
    expect(parseRowId("7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01")).toBe("7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01");
    expect(parseRowId("../users")).toBeUndefined();
    expect(parseRowId(12)).toBeUndefined();
  });
});
