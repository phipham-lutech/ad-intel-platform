import { describe, expect, it } from "vitest";

import {
  formatMultiplier,
  hookBandOf,
  humanizeSlug,
  orderValues,
  pickDetailScope,
  ratioToBaseline,
  toneOf,
  typicalValueOf,
} from "./model";

import type { WinningPattern } from "./model";

const campaign = (appId: string, os: "android" | "ios", spend: string) => ({
  app_id: appId,
  os,
  spend,
  app_name: `App ${appId}`,
});

describe("hookBandOf", () => {
  it("puts seconds into the half-open bands of the backend", () => {
    expect(["0", "0.9", "1", "2.99", "3", "4.9", "5", "45"].map(hookBandOf)).toEqual([
      "0-1",
      "0-1",
      "1-2",
      "2-3",
      "3-5",
      "3-5",
      "5+",
      "5+",
    ]);
  });

  it("returns null for text that is not a number of seconds", () => {
    expect(hookBandOf("fast")).toBeNull();
    expect(hookBandOf("")).toBeNull();
    expect(hookBandOf("-1")).toBeNull();
  });
});

describe("ratio against the App", () => {
  it("is null without both ROAS figures", () => {
    expect(ratioToBaseline(null, 1)).toBeNull();
    expect(ratioToBaseline(1, null)).toBeNull();
    expect(ratioToBaseline(1, 0)).toBeNull();
  });

  it("marks 1.10 and above good, 0.90 and below bad, the rest flat", () => {
    expect([1.1, 1.25, 0.9, 0.5, 1.0, 0.95, null].map(toneOf)).toEqual([
      "good",
      "good",
      "bad",
      "bad",
      "flat",
      "flat",
      "flat",
    ]);
    expect(formatMultiplier(1.25)).toBe("×1.25");
  });
});

describe("pickDetailScope", () => {
  const campaigns = [campaign("a", "android", "100"), campaign("b", "ios", "900"), campaign("a", "ios", "300")];

  it("takes the App and OS of the highest-Spend Campaign", () => {
    expect(pickDetailScope({ filterApp: "all", filterOs: "all", campaigns })).toMatchObject({ appId: "b", os: "ios" });
  });

  it("prefers the App filter, then the OS filter", () => {
    expect(pickDetailScope({ filterApp: "a", filterOs: "all", campaigns })).toMatchObject({ appId: "a", os: "ios" });
    expect(pickDetailScope({ filterApp: "a", filterOs: "android", campaigns })).toMatchObject({
      appId: "a",
      os: "android",
    });
  });

  it("falls back to the App filter when the Creative has no Campaign in that App", () => {
    expect(pickDetailScope({ filterApp: "z", filterOs: "ios", campaigns })).toEqual({
      appId: "z",
      os: "ios",
      appName: null,
    });
  });

  it("has no scope without Campaigns or an App filter", () => {
    expect(pickDetailScope({ filterApp: "all", filterOs: "all", campaigns: [] })).toBeNull();
  });
});

describe("orderValues", () => {
  const rows = [
    { value: "unknown", spend: 900 },
    { value: "5+", spend: 1 },
    { value: "0-1", spend: 5 },
    { value: "2-3", spend: 50 },
  ];

  it("orders Hook Timing by time and always ends with unknown", () => {
    expect(orderValues("hook_seconds", rows, (row) => row.spend).map((row) => row.value)).toEqual([
      "0-1",
      "2-3",
      "5+",
      "unknown",
    ]);
  });

  it("orders other Attributes by Spend with unknown last", () => {
    expect(orderValues("format", rows, (row) => row.spend).map((row) => row.value)).toEqual([
      "2-3",
      "0-1",
      "5+",
      "unknown",
    ]);
  });
});

describe("typicalValueOf", () => {
  const pattern = (status: WinningPattern["status"]) =>
    ({ status, attributes: [{ attribute: "format", typical: "film", values: [] }] }) as unknown as WinningPattern;

  it("reads the typical value only from a ready pattern", () => {
    expect(typicalValueOf(pattern("ready"), "format")).toBe("film");
    expect(typicalValueOf(pattern("insufficient"), "format")).toBeNull();
    expect(typicalValueOf(undefined, "format")).toBeNull();
    expect(typicalValueOf(pattern("ready"), "concept")).toBeNull();
  });
});

describe("humanizeSlug", () => {
  it("spaces underscores and capitalises the first letter", () => {
    expect(humanizeSlug("family_drama")).toBe("Family drama");
    expect(humanizeSlug("9x16")).toBe("9x16");
  });
});
