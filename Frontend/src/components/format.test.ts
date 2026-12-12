import { describe, expect, it } from "vitest";

import { formatClock, formatInteger, formatPercent, formatUsd, isPendingValue } from "./format";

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

describe("formatClock", () => {
  it("renders the HH:mm of the instant in the reporting time zone", () => {
    expect(formatClock("2026-12-13T09:15:00+07:00")).toBe("09:15");
    expect(formatClock("2026-12-13T02:15:00Z")).toBe("09:15");
    expect(formatClock("2026-12-12T18:30:00Z")).toBe("01:30");
  });

  it("returns null for an unparseable value instead of a fake time", () => {
    expect(formatClock("not a date")).toBeNull();
    expect(formatClock("")).toBeNull();
  });
});
