import { describe, expect, it } from "vitest";

import { feeOn, fromPercent, streamShare, toPercent } from "./revenueShare";

import type { ShareInput } from "./revenueShare";

const SUB_APP: ShareInput = {
  monetization: "sub",
  os: "android",
  priceBasis: "gross_incl_tax",
  taxRate: 0.1,
  refundRate: 0,
  iapVerified: false,
  fees: [],
};

describe("revenue share", () => {
  it("turns percents typed by people into the rates the API keeps, and back", () => {
    expect(fromPercent("15")).toBe("0.15");
    expect(fromPercent("6,25")).toBe("0.0625");
    expect(fromPercent("0")).toBe("0");
    expect(fromPercent("100")).toBeNull();
    expect(fromPercent("1.234")).toBeNull();
    expect(fromPercent("")).toBeNull();
    expect(toPercent("0.07")).toBe("7");
    expect(toPercent("0.0625")).toBe("6.25");
  });

  it("takes the latest fee on or before the day, else the store default", () => {
    const fees = [
      { stream: "iap" as const, effective_from: "2026-01-01", rate: "0.15" },
      { stream: "iap" as const, effective_from: "2026-07-01", rate: "0.2" },
    ];
    expect(feeOn(fees, "iap", "ios", "2026-03-01")).toBe(0.15);
    expect(feeOn(fees, "iap", "ios", "2026-07-01")).toBe(0.2);
    expect(feeOn(fees, "iap", "ios", "2025-12-31")).toBe(0.3);
    expect(feeOn(fees, "sub", "android", "2026-03-01")).toBe(0.15);
    expect(feeOn(fees, "sub", "ios", "2026-03-01")).toBe(0.3);
  });

  it("keeps the subscription net of fee and tax, as the database does", () => {
    const share = streamShare(SUB_APP, "sub", "2026-12-15");
    expect(share.counted && share.share.toFixed(6)).toBe("0.772727");
  });

  it("drops the fee for proceeds and the tax for a price without it", () => {
    const net = streamShare({ ...SUB_APP, priceBasis: "net", refundRate: 0.02 }, "sub", "2026-12-15");
    const excl = streamShare({ ...SUB_APP, priceBasis: "gross_excl_tax" }, "sub", "2026-12-15");
    expect(net.counted && net.share).toBeCloseTo(0.98);
    expect(excl.counted && excl.share).toBeCloseTo(0.85);
  });

  it("says why a stream does not count", () => {
    expect(streamShare(SUB_APP, "iap", "2026-12-15")).toEqual({ counted: false, reason: "noStream" });
    expect(streamShare({ ...SUB_APP, monetization: "hybrid" }, "iap", "2026-12-15")).toEqual({
      counted: false,
      reason: "unverified",
    });
    expect(streamShare({ ...SUB_APP, monetization: null }, "sub", "2026-12-15")).toEqual({
      counted: false,
      reason: "noMonetization",
    });
    expect(streamShare({ ...SUB_APP, monetization: "hybrid", iapVerified: true }, "iap", "2026-12-15").counted).toBe(
      true,
    );
  });
});
