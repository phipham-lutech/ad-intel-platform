import { describe, expect, it } from "vitest";

import { APPS } from "../../app/mocks/fixtures";

import { buildPerformance, buildWinningPattern } from "./mocks";
import { ATTRIBUTE_ORDER } from "./model";

const params = (query: string): URLSearchParams => new URLSearchParams(query);
const RANGE = "from=2026-11-18&to=2026-12-17";

describe("attribute performance mock", () => {
  it("covers the 11 Attributes and the rows of each add up to the total", () => {
    const data = buildPerformance(params(RANGE));
    expect(new Set(data.items.map((row) => row.attribute))).toEqual(new Set(ATTRIBUTE_ORDER));
    expect(ATTRIBUTE_ORDER).toHaveLength(11);
    for (const attribute of ATTRIBUTE_ORDER) {
      const rows = data.items.filter((row) => row.attribute === attribute);
      expect(rows.reduce((sum, row) => sum + row.creatives, 0)).toBe(data.total.creatives);
      expect(rows.reduce((sum, row) => sum + Number(row.spend_usd), 0)).toBeCloseTo(Number(data.total.spend_usd), 0);
    }
  });

  it("answers Hook Rate only for exactly one platform", () => {
    expect(buildPerformance(params(RANGE)).items.every((row) => row.hook_rate === null)).toBe(true);
    expect(buildPerformance(params(`${RANGE}&platform=meta`)).items.every((row) => row.hook_rate !== null)).toBe(true);
  });

  it("narrows to one Attribute and scales with the App", () => {
    const one = buildPerformance(params(`${RANGE}&attribute=format`));
    expect(new Set(one.items.map((row) => row.attribute))).toEqual(new Set(["format"]));
    const small = buildPerformance(params(`${RANGE}&app_id=${APPS[2]?.id ?? ""}`));
    expect(Number(small.total.spend_usd)).toBeLessThan(Number(buildPerformance(params(RANGE)).total.spend_usd));
  });
});

describe("winning pattern mock", () => {
  it("is ready for the first App with a Top of a quarter of the candidates", () => {
    const pattern = buildWinningPattern(0, params(RANGE));
    expect(pattern.status).toBe("ready");
    expect(pattern.top_n).toBe(Math.ceil(pattern.candidates / 4));
    expect(pattern.top_creatives).toHaveLength(pattern.top_n);
    for (const entry of pattern.attributes) {
      expect(entry.values.reduce((sum, value) => sum + value.all_count, 0)).toBe(pattern.candidates);
      expect(entry.values.reduce((sum, value) => sum + value.top_count, 0)).toBe(pattern.top_n);
    }
  });

  it("is insufficient for a thin App, a high minimum Spend or Hook Rate without a platform", () => {
    expect(buildWinningPattern(2, params(RANGE))).toMatchObject({
      status: "insufficient",
      reason: "too_few_candidates",
    });
    expect(buildWinningPattern(0, params(`${RANGE}&min_spend=900`)).status).toBe("insufficient");
    expect(buildWinningPattern(0, params(`${RANGE}&ranking=hook_rate`))).toMatchObject({
      status: "insufficient",
      reason: "hook_rate_needs_one_platform",
    });
    expect(buildWinningPattern(0, params(`${RANGE}&ranking=hook_rate&platform=meta`)).status).toBe("ready");
  });
});
