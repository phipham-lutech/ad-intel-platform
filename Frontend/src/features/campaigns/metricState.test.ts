import { describe, expect, it } from "vitest";

import { metricState } from "./metricState";

describe("metricState", () => {
  it("is pending whenever an input is Pending", () => {
    expect(metricState({ pending: true, value: null })).toEqual({ kind: "pending" });
    expect(metricState({ pending: true, value: "1.2" })).toEqual({ kind: "pending" });
  });

  it("is null when the metric is not Pending but has no value (zero denominator)", () => {
    expect(metricState({ pending: false, value: null })).toEqual({ kind: "null" });
  });

  it("keeps zero as a real value", () => {
    expect(metricState({ pending: false, value: "0" })).toEqual({ kind: "value", value: "0" });
  });
});
