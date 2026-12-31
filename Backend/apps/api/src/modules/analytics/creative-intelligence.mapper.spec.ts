import { AnalyticsAttributePerformance, AnalyticsCreativeCost, AnalyticsWinningPattern } from "./analytics.types";
import { mapAttributePerformance, mapCreativeCost, mapWinningPattern } from "./creative-intelligence.mapper";
import { contractExample, firstOf } from "./testing/contract-examples";

const performance = contractExample(
  "analytics-attribute-performance.v1",
  AnalyticsAttributePerformance,
  "AnalyticsAttributePerformance",
  "one_platform",
);
const ready = contractExample(
  "analytics-winning-pattern.v1",
  AnalyticsWinningPattern,
  "AnalyticsWinningPattern",
  "ready",
);
const scope = {
  app_id: null,
  os: "android" as const,
  platform: "meta",
  from: "2026-11-18",
  to: "2026-12-17",
  cohort_age: "d7" as const,
  attribute: null,
};

describe("mapAttributePerformance", () => {
  it("echoes the scope and relays every figure as data-core sent it", () => {
    const mapped = mapAttributePerformance(performance, scope);

    expect(mapped.scope).toEqual(scope);
    expect(mapped.total.spend_usd).toBe("1500");
    expect(mapped.total.roas).toEqual({ value: "0.84", pending: false });
    expect(mapped.items).toHaveLength(3);
    expect(mapped.items[0]).toMatchObject({
      attribute: "hook_type",
      value: "cliffhanger",
      creatives: 5,
      spend_share: "0.6",
      hook_rate: { value: "31.2", pending: false },
    });
    expect(mapped.items[2]?.roas).toEqual({ value: null, pending: true });
  });

  it("keeps a missing Hook Rate as null, not as a pending value", () => {
    const row = { ...firstOf(performance.rows), hook_rate: null };
    const mapped = mapAttributePerformance({ ...performance, rows: [row] }, { ...scope, platform: null });

    expect(mapped.items[0]?.hook_rate).toBeNull();
  });
});

describe("mapWinningPattern", () => {
  const header = { appId: "1c9a7d2f-4e3b-4a6c-8d8e-2f3a4b5c6d7e", platform: null, from: "a", to: "b", minSpend: "100" };

  it("renames the Top Creative id and relays the pattern", () => {
    const mapped = mapWinningPattern(ready, header);

    expect(mapped).toMatchObject({
      app_id: header.appId,
      status: "ready",
      reason: null,
      ranking: "roas",
      min_spend: "100",
      candidates: 12,
      top_n: 3,
    });
    expect(mapped.attributes[0]?.typical).toBe("cliffhanger");
    expect(mapped.attributes[0]?.values[0]).toEqual({
      value: "cliffhanger",
      top_count: 2,
      all_count: 3,
      top_share: "0.666667",
      all_share: "0.25",
      index: "2.666667",
      spend_usd: "640",
      roas: { value: "1.45", pending: false },
    });
    expect(mapped.hook_timing.top).toEqual({ creatives: 2, p25: "1.25", median: "1.5", p75: "1.75" });
    expect(mapped.top_creatives[0]).toEqual({
      id: "0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d",
      display_name: "DRAMA_cliffhanger_v3",
      thumbnail_url: "https://p16-sign.example.com/t/abc.jpeg",
      metric: "1.62",
      spend_usd: "420",
      roas: { value: "1.62", pending: false },
    });
  });
});

describe("mapCreativeCost", () => {
  const header = { appId: "1c9a7d2f-4e3b-4a6c-8d8e-2f3a4b5c6d7e", from: "a", to: "b", minSpend: "20" };
  const example = (name: string) =>
    contractExample("analytics-creative-cost.v1", AnalyticsCreativeCost, "AnalyticsCreativeCost", name);

  it("names the installs and CPI as the Ad Platform's and relays every figure", () => {
    const mapped = mapCreativeCost(example("compared"), header);

    expect(mapped).toMatchObject({ app_id: header.appId, platform: "meta", min_spend: "20", min_creatives: 5 });
    expect(mapped.platforms[1]).toEqual({ platform: "tiktok", spend_usd: "310.25" });
    expect(mapped.total.platform_installs).toEqual({ value: "52300", pending: false });
    expect(mapped.groups[0]).toMatchObject({
      attribute: "hook_type",
      value: "asmr",
      cheaper: 7,
      platform_cpi: { value: "0.070003", pending: false },
      ratio: "0.700029",
      verdict: "cheaper",
    });
    expect(mapped.groups[0]?.samples[0]).toEqual(mapped.creatives[0]);
    expect(mapped.creatives[1]).toEqual({
      id: "0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c02",
      display_name: "Battery_Emoji_Before_After_v1",
      thumbnail_url: null,
      spend_usd: "96",
      platform_installs: { value: "1200", pending: false },
      platform_cpi: { value: "0.08", pending: false },
    });
  });

  it("keeps an App without Spend without a level", () => {
    const mapped = mapCreativeCost(example("no_spend"), header);
    expect(mapped.platform).toBeNull();
    expect(mapped.total.platform_cpi).toEqual({ value: null, pending: true });
    expect(mapped.groups).toEqual([]);
  });
});
