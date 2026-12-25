import { HOURLY_RETENTION_DAYS, granularityOf, planOf } from "./tiers";

describe("planOf", () => {
  it("routes each delivery queue to its Lookback Tier", () => {
    expect(planOf("delivery-hot", "delivery")).toEqual({ tier: "hot", kind: "delivery" });
    expect(planOf("delivery-today", "delivery")).toEqual({ tier: "hot", kind: "delivery" });
    expect(planOf("delivery-stabilize", "delivery")).toEqual({ tier: "stabilize", kind: "delivery" });
    expect(planOf("backfill", "delivery")).toEqual({ tier: "backfill", kind: "delivery" });
  });

  it("routes the structure queue to structure pulls", () => {
    expect(planOf("structure-sync", "structure")).toEqual({ tier: "structure", kind: "structure" });
  });

  it("runs by country on every delivery queue but the one of today's totals", () => {
    const country = "delivery_country";
    expect(planOf("delivery-hot", country)).toEqual({ tier: "hot", kind: country });
    expect(planOf("delivery-stabilize", country)).toEqual({ tier: "stabilize", kind: country });
    expect(planOf("backfill", country)).toEqual({ tier: "backfill", kind: country });
    expect(planOf("delivery-today", country)).toBeNull();
    expect(planOf("structure-sync", country)).toBeNull();
  });

  it("refuses a kind the queue does not carry", () => {
    expect(planOf("delivery-hot", "structure")).toBeNull();
    expect(planOf("structure-sync", "delivery")).toBeNull();
    expect(planOf("backfill", "structure")).toBeNull();
  });

  it("refuses queues and kinds it does not know", () => {
    expect(planOf("fx-daily", "delivery")).toBeNull();
    expect(planOf("delivery-hot", "cohort")).toBeNull();
  });
});

describe("granularityOf", () => {
  it("pulls the Hot and Stabilization tiers by hour at any age", () => {
    expect(granularityOf("hot", 0)).toBe("hourly");
    expect(granularityOf("stabilize", 7)).toBe("hourly");
    expect(granularityOf("hot", HOURLY_RETENTION_DAYS + 40)).toBe("hourly");
  });

  it("keeps backfill hourly while the platform still holds hourly data", () => {
    expect(granularityOf("backfill", HOURLY_RETENTION_DAYS)).toBe("hourly");
  });

  it("falls back to daily for backfill days older than the hourly retention", () => {
    expect(granularityOf("backfill", HOURLY_RETENTION_DAYS + 1)).toBe("daily");
    expect(granularityOf("backfill", 90)).toBe("daily");
  });
});
