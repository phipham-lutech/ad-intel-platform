import { describe, expect, it } from "vitest";

import { dayRanges } from "./dayRanges";

describe("dayRanges", () => {
  it("joins neighbouring days, across a month and a year too", () => {
    expect(dayRanges(["2026-12-26", "2026-12-27", "2026-12-29"])).toEqual({ text: "26/12–27/12, 29/12", hidden: 0 });
    expect(dayRanges(["2026-12-31", "2027-01-01"])).toEqual({ text: "31/12–01/01", hidden: 0 });
  });

  it("counts the days past the limit instead of listing them", () => {
    const days = ["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-06"];
    expect(dayRanges(days, 2)).toEqual({ text: "01/12, 03/12", hidden: 2 });
  });

  it("is empty without days", () => {
    expect(dayRanges([])).toEqual({ text: "", hidden: 0 });
  });
});
