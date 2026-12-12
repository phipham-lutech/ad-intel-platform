import { describe, expect, it } from "vitest";

import { formatInteger, formatPercent, formatUsd, isPendingValue } from "./format";

describe("isPendingValue", () => {
  it.each([null, undefined, "", "  ", Number.NaN, Number.POSITIVE_INFINITY, "abc", "NaN"])(
    "treats %s as pending",
    (v) => {
      expect(isPendingValue(v)).toBe(true);
    },
  );

  it.each([0, "0", "0.0000", 12.5, "1234.5678", -3])("treats %s as a real value", (v) => {
    expect(isPendingValue(v)).toBe(false);
  });
});

describe("formatters", () => {
  it("formats USD with the requested fraction digits", () => {
    expect(formatUsd(1234.5)).toBe("$1,235");
    expect(formatUsd("1234.5", 2)).toBe("$1,234.50");
    expect(formatUsd(0)).toBe("$0");
  });

  it("formats integers with thousands separators", () => {
    expect(formatInteger(1234567)).toBe("1,234,567");
    expect(formatInteger("0")).toBe("0");
  });

  it("formats ratios as percentages", () => {
    expect(formatPercent(0.908)).toBe("90.8%");
    expect(formatPercent("0.5123", 2)).toBe("51.23%");
    expect(formatPercent(0)).toBe("0.0%");
  });
});
