import { describe, expect, it } from "vitest";

import {
  byStatus,
  ciScaleMax,
  ciVerdict,
  countByStatus,
  formatLift,
  formatLiftProse,
  insightSubject,
  matchesFilters,
  paginate,
  sortLiftRows,
} from "./model";

import type { Insight, LiftRow } from "./model";

const lift = (overrides: Partial<LiftRow>): LiftRow => ({
  id: "r",
  computed_on: "2026-12-12",
  basis: "mmp",
  app_id: "a",
  os: "android",
  platform: "meta",
  cohort_age: "d7",
  attribute: "hook_type",
  value: "question",
  with_n: 30,
  without_n: 60,
  win_rate_with: "0.3000",
  win_rate_without: "0.2000",
  lift: "1.5000",
  ci_low: "1.1000",
  ci_high: "2.0000",
  ...overrides,
});

const insight = (overrides: Partial<Insight>): Insight => ({
  id: "i",
  status: "proposed",
  scope: { app_id: null, os: null, platform: null },
  statement_code: "ATTRIBUTE_LIFT_HIGH",
  params: { attribute: "hook_type", value: "question", lift: "1.42" },
  evidence_lift_ids: [],
  ai_text_vi: null,
  reviewed_by: null,
  reviewed_at: null,
  created_at: "2026-12-13T09:15:00+07:00",
  ...overrides,
});

describe("ciVerdict", () => {
  it("is above when the whole interval sits over 1.0", () => {
    expect(ciVerdict({ ci_low: "1.0512", ci_high: "1.9204" })).toBe("above");
  });

  it("is below when the whole interval sits under 1.0", () => {
    expect(ciVerdict({ ci_low: "0.4000", ci_high: "0.9000" })).toBe("below");
  });

  it("is overlap when the interval contains 1.0, including the boundaries", () => {
    expect(ciVerdict({ ci_low: "0.8000", ci_high: "1.3000" })).toBe("overlap");
    expect(ciVerdict({ ci_low: "1.0000", ci_high: "1.3000" })).toBe("overlap");
    expect(ciVerdict({ ci_low: "0.7000", ci_high: "1.0000" })).toBe("overlap");
  });
});

describe("formatting", () => {
  it("formats lift to two decimals and falls back for invalid input", () => {
    expect(formatLift("1.4207")).toBe("1.42");
    expect(formatLift("abc")).toBe("–");
  });

  it("writes lift with a decimal comma inside Vietnamese statements", () => {
    expect(formatLiftProse("2.1234")).toBe("2,12");
    expect(formatLiftProse("abc")).toBe("–");
  });

  it("widens the CI scale to the next half step above the highest bound, at least 2", () => {
    expect(ciScaleMax([lift({ ci_high: "1.2000" })])).toBe(2);
    expect(ciScaleMax([lift({ ci_high: "3.1000" })])).toBe(3.5);
    expect(ciScaleMax([])).toBe(2);
  });
});

describe("sortLiftRows", () => {
  const rows = [
    lift({ id: "a", lift: "1.2000", value: "b" }),
    lift({ id: "b", lift: "2.5000", value: "a" }),
    lift({ id: "c", lift: "bad", value: "c" }),
  ];

  it("sorts numerically and keeps unparsable values last in both directions", () => {
    expect(sortLiftRows(rows, { key: "lift", direction: "desc" }).map((row) => row.id)).toEqual(["b", "a", "c"]);
    expect(sortLiftRows(rows, { key: "lift", direction: "asc" }).map((row) => row.id)).toEqual(["a", "b", "c"]);
  });

  it("sorts by attribute then value as text", () => {
    expect(sortLiftRows(rows, { key: "attribute", direction: "asc" }).map((row) => row.value)).toEqual(["a", "b", "c"]);
  });

  it("does not mutate the input", () => {
    const copy = [...rows];
    sortLiftRows(rows, { key: "lift", direction: "asc" });
    expect(rows).toEqual(copy);
  });
});

describe("paginate", () => {
  const rows = Array.from({ length: 45 }, (_, index) => index);

  it("slices a page and reports the displayed range", () => {
    const page = paginate(rows, 1, 20);
    expect(page.items).toHaveLength(20);
    expect([page.from, page.to, page.total]).toEqual([21, 40, 45]);
    expect([page.hasPrevious, page.hasNext]).toEqual([true, true]);
  });

  it("clamps an out-of-range page to the last page", () => {
    const page = paginate(rows, 9, 20);
    expect([page.from, page.to, page.hasNext]).toEqual([41, 45, false]);
  });

  it("returns an empty zero-based range for no rows", () => {
    const page = paginate([], 0, 20);
    expect([page.from, page.to, page.total, page.hasNext, page.hasPrevious]).toEqual([0, 0, 0, false, false]);
  });
});

describe("insight helpers", () => {
  it("counts and groups by status", () => {
    const list = [insight({ id: "1" }), insight({ id: "2", status: "confirmed" }), insight({ id: "3" })];
    expect(countByStatus(list)).toEqual({ proposed: 2, confirmed: 1, retired: 0 });
    expect(byStatus(list, "proposed").map((item) => item.id)).toEqual(["1", "3"]);
  });

  it("matches insights whose scope is wider than, or equal to, the global filters", () => {
    const filters = { app: "a1", os: "ios", platform: "meta", range: "30d" } as const;
    expect(matchesFilters(insight({}), filters)).toBe(true);
    expect(matchesFilters(insight({ scope: { app_id: "a1", os: "ios", platform: "meta" } }), filters)).toBe(true);
    expect(matchesFilters(insight({ scope: { app_id: "a2", os: null, platform: null } }), filters)).toBe(false);
    expect(matchesFilters(insight({ scope: { app_id: null, os: "android", platform: null } }), filters)).toBe(false);
    expect(matchesFilters(insight({ scope: { app_id: null, os: null, platform: "tiktok" } }), filters)).toBe(false);
  });

  it("reads the subject from params and rejects incomplete params", () => {
    expect(insightSubject(insight({}))).toEqual({ attribute: "hook_type", value: "question", lift: "1.42" });
    expect(insightSubject(insight({ params: { attribute: "hook_type" } }))).toBeNull();
    expect(insightSubject(insight({ params: { attribute: "hook_seconds", value: 3 } }))).toEqual({
      attribute: "hook_seconds",
      value: "3",
      lift: "",
    });
  });
});
