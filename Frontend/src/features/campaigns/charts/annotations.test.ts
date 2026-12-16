import { describe, expect, it } from "vitest";

import { annotationsOf } from "./annotations";

describe("annotationsOf", () => {
  it("labels the peak above, the trough below and the latest value", () => {
    expect(annotationsOf([null, 0.9, 1.4, 0.8, 1.1, 1.0])).toEqual([
      { index: 2, placement: "above" },
      { index: 3, placement: "below" },
      { index: 5, placement: "below" },
    ]);
  });

  it("labels a rising curve once at each end", () => {
    expect(annotationsOf([0.8, 0.82, 0.85, 0.87, null, null])).toEqual([
      { index: 0, placement: "below" },
      { index: 3, placement: "above" },
    ]);
  });

  it("returns nothing when every value is Pending", () => {
    expect(annotationsOf([null, null])).toEqual([]);
  });
});
