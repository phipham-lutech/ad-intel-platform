import { describe, expect, it } from "vitest";

import { gapsOf } from "./curve";

const x = (index: number): number => index * 10;
const y = (value: number): number => value;

describe("gapsOf", () => {
  it("draws one dashed segment across a run of missing values", () => {
    expect(gapsOf([1, null, null, 4], x, y)).toEqual([{ x1: 0, y1: 1, x2: 30, y2: 4 }]);
  });

  it("draws nothing when the series has no missing values", () => {
    expect(gapsOf([1, 2, 3], x, y)).toEqual([]);
  });

  it("ignores missing values at the start or the end", () => {
    expect(gapsOf([null, 2, 3, null], x, y)).toEqual([]);
  });

  it("draws a segment for each separate gap", () => {
    expect(gapsOf([1, null, 3, null, 5], x, y)).toEqual([
      { x1: 0, y1: 1, x2: 20, y2: 3 },
      { x1: 20, y1: 3, x2: 40, y2: 5 },
    ]);
  });
});
