import { AdjustPlatformError } from "@adintel/platform-clients";

import { sliceReport, type SliceRowKey } from "./slice";

function key(day: string, sortKey: string, appToken = "tok_a"): SliceRowKey {
  return { appToken, day, sortKey };
}

function parsed(payload: string): { rows: unknown[]; warnings?: unknown } {
  return JSON.parse(payload) as { rows: unknown[]; warnings?: unknown };
}

const RANGE = { from: "2026-12-10", to: "2026-12-12" };
const SCOPE = { appTokens: ["tok_a"], ...RANGE };

describe("sliceReport", () => {
  it("returns one payload per day of the range, oldest first, including days without a row", () => {
    const body = JSON.stringify({
      rows: [
        { day: "2026-12-12", campaign_id_network: "c2" },
        { day: "2026-12-10", campaign_id_network: "c1" },
      ],
    });
    const slices = sliceReport(body, [key("2026-12-12", "c2"), key("2026-12-10", "c1")], SCOPE);
    expect(slices.map((slice) => slice.day)).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(parsed(slices[0]?.payload ?? "").rows).toEqual([{ day: "2026-12-10", campaign_id_network: "c1" }]);
    expect(parsed(slices[1]?.payload ?? "").rows).toEqual([]);
    expect(parsed(slices[2]?.payload ?? "").rows).toEqual([{ day: "2026-12-12", campaign_id_network: "c2" }]);
  });

  it("keeps the original row objects untouched so Pending (null, absent) and Zero stay as Adjust sent them", () => {
    const row = { day: "2026-12-11", installs: "0", ad_revenue_total_d3: null, clicks: "5" };
    const [slice] = sliceReport(JSON.stringify({ rows: [row] }), [key("2026-12-11", "c")], {
      appTokens: ["tok_a"],
      from: "2026-12-11",
      to: "2026-12-11",
    });
    expect(parsed(slice?.payload ?? "").rows).toEqual([row]);
  });

  it("sorts the rows of a day by their key so a reordered response gives the same bytes", () => {
    const a = { day: "2026-12-10", id: "a" };
    const b = { day: "2026-12-10", id: "b" };
    const keyA = key("2026-12-10", "a");
    const keyB = key("2026-12-10", "b");
    const forward = sliceReport(JSON.stringify({ rows: [a, b] }), [keyA, keyB], SCOPE);
    const reversed = sliceReport(JSON.stringify({ rows: [b, a] }), [keyB, keyA], SCOPE);
    expect(reversed[0]?.payload).toBe(forward[0]?.payload);
  });

  it("drops the range totals so a change on one day does not change the bytes of the other days", () => {
    const rows = [
      { day: "2026-12-10", installs: "5" },
      { day: "2026-12-11", installs: "7" },
    ];
    const keys = [key("2026-12-10", "a"), key("2026-12-11", "a")];
    const before = sliceReport(JSON.stringify({ rows, totals: { installs: "12" } }), keys, SCOPE);
    const changedRows = [rows[0], { day: "2026-12-11", installs: "9" }];
    const after = sliceReport(JSON.stringify({ rows: changedRows, totals: { installs: "14" } }), keys, SCOPE);
    expect(after[0]?.payload).toBe(before[0]?.payload);
    expect(after[1]?.payload).not.toBe(before[1]?.payload);
    expect(parsed(before[0]?.payload ?? "")).not.toHaveProperty("totals");
  });

  it("keeps only range-independent top-level keys of the response, such as warnings", () => {
    const body = JSON.stringify({ rows: [], warnings: ["partial data"] });
    const [slice] = sliceReport(body, [], SCOPE);
    expect(parsed(slice?.payload ?? "").warnings).toEqual(["partial data"]);
  });

  it("rejects a row whose day is outside the requested range", () => {
    const body = JSON.stringify({ rows: [{ day: "2026-12-20" }] });
    expect(() => sliceReport(body, [key("2026-12-20", "c")], SCOPE)).toThrow(AdjustPlatformError);
  });

  it("rejects a body that is not JSON, has no rows array or disagrees with the parsed rows", () => {
    expect(() => sliceReport("not json", [], SCOPE)).toThrow(AdjustPlatformError);
    expect(() => sliceReport(JSON.stringify({ rows: "no" }), [], SCOPE)).toThrow(AdjustPlatformError);
    expect(() => sliceReport(JSON.stringify({ rows: [{}] }), [], SCOPE)).toThrow(AdjustPlatformError);
  });

  it("cuts a multi-app body into one payload per app and day, empty days included, in the order of the scope", () => {
    const body = JSON.stringify({
      rows: [
        { day: "2026-12-12", app_token: "tok_b", campaign_id_network: "c1" },
        { day: "2026-12-10", app_token: "tok_a", campaign_id_network: "c1" },
      ],
    });
    const slices = sliceReport(body, [key("2026-12-12", "c1", "tok_b"), key("2026-12-10", "c1", "tok_a")], {
      appTokens: ["tok_a", "tok_b"],
      ...RANGE,
    });
    expect(slices.map((slice) => [slice.appToken, slice.day])).toEqual([
      ["tok_a", "2026-12-10"],
      ["tok_a", "2026-12-11"],
      ["tok_a", "2026-12-12"],
      ["tok_b", "2026-12-10"],
      ["tok_b", "2026-12-11"],
      ["tok_b", "2026-12-12"],
    ]);
    expect(parsed(slices[5]?.payload ?? "").rows).toEqual([
      { day: "2026-12-12", app_token: "tok_b", campaign_id_network: "c1" },
    ]);
    expect(parsed(slices[1]?.payload ?? "").rows).toEqual([]);
  });

  it("rejects a row of an app the call did not ask for", () => {
    const body = JSON.stringify({ rows: [{ day: "2026-12-10", app_token: "tok_x" }] });
    expect(() => sliceReport(body, [key("2026-12-10", "", "tok_x")], SCOPE)).toThrow(AdjustPlatformError);
  });
});
