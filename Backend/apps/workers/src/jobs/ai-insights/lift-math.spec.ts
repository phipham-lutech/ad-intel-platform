import { compareToOne, coverageKeyOfRow, directionOf, liftRowId, strengthOf } from "./lift-math";
import { liftRow, noisyLiftRow, weakLiftRow } from "./testing/fixtures";

describe("compareToOne", () => {
  it.each([
    ["1.000000", 0],
    ["1", 0],
    ["1.000001", 1],
    ["0.999999", -1],
    ["12.5", 1],
    ["0", -1],
  ])("compares %s with 1", (value, expected) => {
    expect(compareToOne(value)).toBe(expected);
  });

  it("refuses text that is not a decimal", () => {
    expect(() => compareToOne("abc")).toThrow(RangeError);
  });
});

describe("directionOf", () => {
  it("is outperforms when the whole interval is above 1", () => {
    expect(directionOf(liftRow())).toBe("outperforms");
  });

  it("is underperforms when the whole interval is below 1", () => {
    expect(directionOf(weakLiftRow())).toBe("underperforms");
  });

  it("is null when the interval contains 1", () => {
    expect(directionOf(noisyLiftRow())).toBeNull();
  });

  it("is null when a bound sits exactly on 1", () => {
    expect(directionOf(liftRow({ ciLow: "1.000000" }))).toBeNull();
    expect(directionOf(weakLiftRow({ ciHigh: "1.000000" }))).toBeNull();
  });

  it("is null when the Lift is undefined, whatever the bounds say", () => {
    expect(directionOf(liftRow({ lift: null }))).toBeNull();
  });

  it("is outperforms with an open upper bound, and null with an open lower bound when nothing is below 1", () => {
    expect(directionOf(liftRow({ ciHigh: null }))).toBe("outperforms");
    expect(directionOf(liftRow({ ciLow: null }))).toBeNull();
  });

  it("is underperforms with an open lower bound", () => {
    expect(directionOf(weakLiftRow({ ciLow: null }))).toBe("underperforms");
  });
});

describe("strengthOf", () => {
  it("ranks both directions by how far the interval stays from 1", () => {
    expect(strengthOf(liftRow({ ciLow: "2.000000" }), "outperforms")).toBe(2);
    expect(strengthOf(weakLiftRow({ ciHigh: "0.500000" }), "underperforms")).toBe(2);
  });
});

describe("liftRowId", () => {
  it("is a stable UUID v5 of the primary key", () => {
    const id = liftRowId(liftRow());
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(liftRowId(liftRow())).toBe(id);
  });

  it("changes with any part of the key, and not with the measured values", () => {
    const id = liftRowId(liftRow());
    expect(liftRowId(liftRow({ computedOn: "2026-12-13" }))).not.toBe(id);
    expect(liftRowId(liftRow({ cohortAge: "d14" }))).not.toBe(id);
    expect(liftRowId(liftRow({ basis: "platform_only" }))).not.toBe(id);
    expect(liftRowId(liftRow({ value: "other" }))).not.toBe(id);
    expect(liftRowId(liftRow({ lift: "9.000000", withN: 99 }))).toBe(id);
  });
});

describe("coverageKeyOfRow", () => {
  it("ignores the cohort age and the day, so one finding seen twice is one Insight", () => {
    const key = coverageKeyOfRow(liftRow(), "outperforms");
    expect(coverageKeyOfRow(liftRow({ cohortAge: "d14", computedOn: "2026-12-15" }), "outperforms")).toBe(key);
    expect(coverageKeyOfRow(liftRow(), "underperforms")).not.toBe(key);
    expect(coverageKeyOfRow(liftRow({ basis: "platform_only" }), "outperforms")).not.toBe(key);
  });
});
