import { describe, expect, it } from "vitest";

import { buildPerformance } from "../attribute-intel/mocks";

import { bestKnownAttribute, isAllUnknown, knownShareOf, openingAttribute, shareText } from "./performanceModel";

import type { AttributePerformanceRow } from "../attribute-intel/model";

const { total } = buildPerformance(new URLSearchParams("from=2026-11-18&to=2026-12-17"));
const row = (attribute: string, value: string, share: string | null): AttributePerformanceRow => ({
  ...total,
  attribute,
  value,
  spend_share: share,
});

describe("known share of Spend", () => {
  it("adds up the known values and leaves the unknown group out", () => {
    expect(knownShareOf([row("cta", "a", "0.5"), row("cta", "b", "0.25"), row("cta", "unknown", "0.25")])).toBe(0.75);
    expect(knownShareOf([row("cta", "a", "0.333333"), row("cta", "b", "0.666666")])).toBe(1);
    expect(knownShareOf([row("cta", "unknown", "1")])).toBe(0);
  });

  it("is not known without rows or without Spend", () => {
    expect(knownShareOf([])).toBeNull();
    expect(knownShareOf([row("cta", "a", null)])).toBeNull();
  });

  it("never rounds a partial share to 0% or 100%", () => {
    expect([null, 0, 0.004, 0.42, 0.998, 1].map(shareText)).toEqual(["—", "0%", "<1%", "42%", "99%", "100%"]);
  });
});

describe("opening Attribute", () => {
  const hookUnknown = row("hook_type", "unknown", "1");

  it("stays on Hook type while it has a value, even a small one", () => {
    const items = [row("hook_type", "shock", "0.1"), row("hook_type", "unknown", "0.9"), row("format", "film", "1")];
    expect(openingAttribute(items)).toBe("hook_type");
    expect(openingAttribute([])).toBe("hook_type");
  });

  it("moves to the best known Attribute when Hook type has none", () => {
    const items = [
      hookUnknown,
      row("format", "film", "0.3"),
      row("format", "unknown", "0.7"),
      row("aspect_ratio", "9x16", "0.8"),
      row("aspect_ratio", "unknown", "0.2"),
    ];
    expect(openingAttribute(items)).toBe("aspect_ratio");
    expect(bestKnownAttribute(items)).toEqual({ attribute: "aspect_ratio", known: 0.8 });
  });

  it("stays on Hook type when nothing is known", () => {
    expect(isAllUnknown([hookUnknown])).toBe(true);
    expect(bestKnownAttribute([hookUnknown])).toBeNull();
    expect(openingAttribute([hookUnknown])).toBe("hook_type");
  });
});
