import { describe, expect, it } from "vitest";

import { blockSize, niceDomain, pendingRanges } from "./scale";

describe("niceDomain", () => {
  it("rounds the bounds outward to a readable step and lists every tick", () => {
    expect(niceDomain([11_240, 14_870], { includeZero: true })).toEqual({
      min: 0,
      max: 15_000,
      ticks: [0, 5000, 10_000, 15_000],
    });
  });

  it("keeps a non-zero baseline for line series", () => {
    const domain = niceDomain([0.41, 0.47], { includeZero: false });
    expect(domain.min).toBeGreaterThan(0.3);
    expect(domain.max).toBeLessThan(0.6);
    expect(domain.ticks[0]).toBe(domain.min);
    expect(domain.ticks[domain.ticks.length - 1]).toBe(domain.max);
  });

  it("includes zero for bar series that go negative", () => {
    const domain = niceDomain([-0.006, 0.016], { includeZero: true });
    expect(domain.min).toBeLessThan(0);
    expect(domain.ticks).toContain(0);
  });

  it("returns a usable domain for a flat or empty series", () => {
    const flat = niceDomain([5, 5], { includeZero: false });
    expect(flat.max).toBeGreaterThan(flat.min);
    expect(niceDomain([], { includeZero: true }).max).toBeGreaterThan(0);
  });
});

describe("pendingRanges", () => {
  it("groups consecutive pending points into one range", () => {
    expect(pendingRanges([0.4, 0.41, null, null, null])).toEqual([{ from: 2, to: 4 }]);
    expect(pendingRanges([null, 0.4, null])).toEqual([
      { from: 0, to: 0 },
      { from: 2, to: 2 },
    ]);
    expect(pendingRanges([0.1, 0.2])).toEqual([]);
  });
});

describe("blockSize", () => {
  const domain = { min: 0, max: 20_000, ticks: [0, 10_000, 20_000] };

  it("splits a tick into whole blocks and uses fewer, larger ones when the pane is low", () => {
    expect(blockSize(domain, 200)).toBe(1000);
    expect(blockSize(domain, 100)).toBe(2000);
    expect(blockSize(domain, 10)).toBe(10_000);
  });
});
