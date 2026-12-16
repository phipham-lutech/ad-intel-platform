import { HOT_MAX_AGE_DAYS, STABILIZATION_MAX_AGE_DAYS, lookbackTierOfAge } from "./lookback";

describe("Lookback Tiers (spec 7.6)", () => {
  it("keeps T-0..T-7 on Hot", () => {
    expect(lookbackTierOfAge(0)).toBe("hot");
    expect(lookbackTierOfAge(7)).toBe("hot");
    expect(HOT_MAX_AGE_DAYS).toBe(7);
  });

  it("keeps T-8..T-30 on Stabilization", () => {
    expect(lookbackTierOfAge(8)).toBe("stabilization");
    expect(lookbackTierOfAge(30)).toBe("stabilization");
    expect(STABILIZATION_MAX_AGE_DAYS).toBe(30);
  });

  it("leaves every older day to backfill", () => {
    expect(lookbackTierOfAge(31)).toBe("backfill");
    expect(lookbackTierOfAge(90)).toBe("backfill");
  });
});
