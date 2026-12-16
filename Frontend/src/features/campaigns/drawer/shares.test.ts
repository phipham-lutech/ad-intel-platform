import { describe, expect, it } from "vitest";

import { sharesOf } from "./shares";

describe("sharesOf", () => {
  it("splits amounts into shares that add up to exactly 100", () => {
    const shares = sharesOf([1, 1, 1]);
    expect(shares).toEqual([33.4, 33.3, 33.3]);
    expect((shares ?? []).reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 6);
  });

  it("keeps a zero stream at zero", () => {
    expect(sharesOf([250, 0, 750])).toEqual([25, 0, 75]);
  });

  it("returns null when there is nothing to split", () => {
    expect(sharesOf([0, 0, 0])).toBeNull();
  });
});
