import { describe, expect, it } from "vitest";

import { answerOf, cheaperKinds, gapOf, pricierKinds, unlabelledAttributes } from "./costModel";

import type { CreativeCost, CreativeCostGroup } from "../attribute-intel/model";

const figure = (value: string | null) => ({ pending: false, value });

const group = (value: string, verdict: CreativeCostGroup["verdict"], ratio: string | null): CreativeCostGroup => ({
  attribute: "format",
  value,
  creatives: 8,
  cheaper: 4,
  spend_usd: "400.00",
  platform_installs: figure("400"),
  platform_cpi: figure(ratio),
  ratio,
  verdict,
  samples: [],
});

const cost = (groups: CreativeCostGroup[], total: Partial<CreativeCost["total"]> = {}): CreativeCost => ({
  app_id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b11",
  platform: "meta",
  platforms: [{ platform: "meta", spend_usd: "900.00" }],
  from: "2026-12-18",
  to: "2026-12-31",
  min_spend: "20",
  min_creatives: 5,
  total: {
    spend_usd: "900.00",
    platform_installs: figure("900"),
    platform_cpi: figure("1"),
    creatives: 20,
    compared: 16,
    ...total,
  },
  coverage: [
    { attribute: "format", labelled: 16 },
    { attribute: "concept", labelled: 0 },
  ],
  groups,
  creatives: [],
});

describe("answerOf", () => {
  it("recommends a kind only when one is cheaper than the App", () => {
    expect(answerOf(cost([group("film", "cheaper", "0.7"), group("card", "pricier", "1.4")]))).toBe("make_more");
    expect(answerOf(cost([group("film", "similar", "1.0"), group("card", "too_few", "0.4")]))).toBe("no_difference");
  });

  it("says what is missing when nothing can be recommended", () => {
    expect(answerOf(cost([group("film", "too_few", "0.4")]))).toBe("too_few");
    expect(answerOf(cost([]))).toBe("no_labels");
    expect(answerOf(cost([], { compared: 0 }))).toBe("none_compared");
    expect(answerOf(cost([], { platform_cpi: figure(null) }))).toBe("no_install");
  });
});

describe("named kinds", () => {
  it("names at most three kinds, the cheapest and the dearest first", () => {
    const data = cost([
      group("a", "cheaper", "0.5"),
      group("b", "cheaper", "0.6"),
      group("c", "cheaper", "0.7"),
      group("d", "cheaper", "0.8"),
      group("e", "pricier", "1.2"),
      group("f", "pricier", "1.6"),
      group("g", "too_few", "3.0"),
    ]);
    expect(cheaperKinds(data).map((entry) => entry.value)).toEqual(["a", "b", "c"]);
    expect(pricierKinds(data).map((entry) => entry.value)).toEqual(["f", "e"]);
  });
});

describe("gapOf", () => {
  it("is the distance from the App's CPI, or null without an Install", () => {
    expect(gapOf("0.7")).toBeCloseTo(-0.3);
    expect(gapOf("1.25")).toBeCloseTo(0.25);
    expect(gapOf(null)).toBeNull();
  });
});

describe("unlabelledAttributes", () => {
  it("lists every Attribute no compared Creative has a label for", () => {
    const missing = unlabelledAttributes(cost([]));
    expect(missing).toHaveLength(10);
    expect(missing).not.toContain("format");
    expect(missing).toContain("concept");
  });
});
