import { describe, expect, it } from "vitest";

import {
  DEFAULT_FILTERS,
  filtersToSearch,
  filterWindow,
  formatRangeCaption,
  parseFilters,
  resolveRange,
  validateWindow,
} from "./filters";

describe("parseFilters", () => {
  it("returns defaults for an empty search", () => {
    expect(parseFilters({})).toEqual(DEFAULT_FILTERS);
    expect(DEFAULT_FILTERS).toEqual({ app: "all", os: "all", platform: "all", range: "30d" });
  });

  it("reads valid values", () => {
    expect(parseFilters({ app: "com.lutech.solitaire", os: "ios", platform: "tiktok", range: "7d" })).toEqual({
      app: "com.lutech.solitaire",
      os: "ios",
      platform: "tiktok",
      range: "7d",
    });
  });

  it.each([
    [{ os: "windows" }, "os"],
    [{ platform: "snap" }, "platform"],
    [{ range: "1y" }, "range"],
    [{ app: "" }, "app"],
    [{ app: "has space" }, "app"],
    [{ app: "<script>" }, "app"],
    [{ app: 42 }, "app"],
    [{ os: ["ios"] }, "os"],
  ])("falls back to the default for the invalid value %j", (search, key) => {
    const parsed = parseFilters(search);
    expect(parsed[key as keyof typeof parsed]).toBe(DEFAULT_FILTERS[key as keyof typeof DEFAULT_FILTERS]);
  });

  it("ignores unrelated search params", () => {
    expect(parseFilters({ tab: "winner", os: "android" })).toEqual({ ...DEFAULT_FILTERS, os: "android" });
  });
});

describe("filtersToSearch", () => {
  it("omits defaults by setting them to undefined so the URL stays clean", () => {
    expect(filtersToSearch(DEFAULT_FILTERS)).toEqual({
      app: undefined,
      os: undefined,
      platform: undefined,
      range: undefined,
    });
  });

  it("keeps only non-default values", () => {
    expect(filtersToSearch({ app: "com.x", os: "all", platform: "meta", range: "90d" })).toEqual({
      app: "com.x",
      os: undefined,
      platform: "meta",
      range: "90d",
    });
  });

  it("round-trips through parseFilters", () => {
    const state = { app: "com.x", os: "ios", platform: "google", range: "14d" } as const;
    const search = Object.fromEntries(Object.entries(filtersToSearch(state)).filter(([, v]) => v !== undefined));
    expect(parseFilters(search)).toEqual(state);
  });
});

describe("resolveRange", () => {
  it("ends yesterday in Asia/Ho_Chi_Minh and spans N days inclusive", () => {
    const now = new Date("2026-12-13T02:15:00Z");
    expect(resolveRange("30d", now)).toEqual({ from: "2026-11-13", to: "2026-12-12" });
    expect(resolveRange("7d", now)).toEqual({ from: "2026-12-06", to: "2026-12-12" });
  });

  it("uses the UTC+7 calendar day, not the UTC day", () => {
    const lateUtc = new Date("2026-12-12T18:30:00Z");
    expect(resolveRange("7d", lateUtc)).toEqual({ from: "2026-12-06", to: "2026-12-12" });
    const earlyUtc = new Date("2026-12-12T16:30:00Z");
    expect(resolveRange("7d", earlyUtc)).toEqual({ from: "2026-12-05", to: "2026-12-11" });
  });

  it("crosses a year boundary", () => {
    expect(resolveRange("14d", new Date("2027-01-05T03:00:00Z"))).toEqual({ from: "2026-12-22", to: "2027-01-04" });
  });
});

describe("formatRangeCaption", () => {
  it("renders dd/MM–dd/MM", () => {
    expect(formatRangeCaption({ from: "2026-11-13", to: "2026-12-12" })).toBe("13/11–12/12");
  });
});

describe("custom day range", () => {
  const custom = { from: "2026-11-01", to: "2026-11-30" };

  it("reads a valid from/to pair as a custom range that wins over the preset", () => {
    expect(parseFilters({ range: "7d", ...custom })).toEqual({ ...DEFAULT_FILTERS, range: "custom", window: custom });
  });

  it.each([
    [{ from: "2026-11-30", to: "2026-11-01" }],
    [{ from: "2026-02-30", to: "2026-03-02" }],
    [{ from: "2026-01-01", to: "2026-12-01" }],
    [{ from: "2026-11-01" }],
    [{ from: "11/01/2026", to: "2026-11-30" }],
  ])("falls back to the preset for the invalid window %j", (search) => {
    expect(parseFilters({ range: "14d", ...search })).toEqual({ ...DEFAULT_FILTERS, range: "14d" });
  });

  it("writes from/to and drops range in the URL, and round-trips", () => {
    const state = { ...DEFAULT_FILTERS, range: "custom", window: custom } as const;
    const search = filtersToSearch(state);
    expect(search).toEqual({ from: custom.from, to: custom.to });
    expect(parseFilters({ ...search })).toEqual(state);
  });

  it("resolves the query window from the custom range", () => {
    expect(filterWindow({ ...DEFAULT_FILTERS, range: "custom", window: custom })).toEqual(custom);
    expect(filterWindow(DEFAULT_FILTERS, new Date("2026-12-13T02:15:00Z"))).toEqual({
      from: "2026-11-13",
      to: "2026-12-12",
    });
  });

  it("validates order, length and the latest reporting day", () => {
    expect(validateWindow(custom, "2026-12-12")).toBeNull();
    expect(validateWindow({ from: "", to: "2026-11-30" }, "2026-12-12")).toBe("required");
    expect(validateWindow({ from: "2026-11-30", to: "2026-11-01" }, "2026-12-12")).toBe("order");
    expect(validateWindow({ from: "2026-12-01", to: "2026-12-13" }, "2026-12-12")).toBe("future");
    expect(validateWindow({ from: "2026-08-01", to: "2026-12-01" }, "2026-12-12")).toBe("tooLong");
    expect(validateWindow({ from: "2026-09-02", to: "2026-12-02" }, "2026-12-12")).toBeNull();
  });
});
