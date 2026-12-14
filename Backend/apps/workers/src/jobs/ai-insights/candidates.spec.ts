import { selectCandidateGroups } from "./candidates";
import { coverageKeyOfRow } from "./lift-math";
import { APP_B, liftRow, noisyLiftRow, weakLiftRow } from "./testing/fixtures";

const OPTIONS = { maxPerGroup: 10, maxGroups: 20 };

describe("selectCandidateGroups", () => {
  it("leaves out rows whose interval contains 1", () => {
    expect(selectCandidateGroups([noisyLiftRow(), liftRow({ lift: null })], new Set(), OPTIONS)).toEqual([]);
  });

  it("groups by App, OS, Ad Platform and basis, and never mixes mmp with platform_only", () => {
    const rows = [
      liftRow(),
      liftRow({ attribute: "cta", value: "install_now" }),
      liftRow({ basis: "platform_only" }),
      liftRow({ appId: APP_B }),
      liftRow({ platformCode: "tiktok" }),
      liftRow({ os: "ios" }),
    ];
    const groups = selectCandidateGroups(rows, new Set(), OPTIONS);
    expect(groups).toHaveLength(5);
    const mmp = groups.find(
      (group) => group.basis === "mmp" && group.platformCode === "meta" && group.os === "android",
    );
    expect(mmp?.candidates.map((candidate) => candidate.evidenceId)).toEqual(["E1", "E2"]);
  });

  it("numbers evidence from E1 in each group and orders the strongest first, both directions together", () => {
    const rows = [
      liftRow({ value: "a", ciLow: "1.100000" }),
      weakLiftRow({ value: "b", ciHigh: "0.400000" }),
      liftRow({ value: "c", ciLow: "1.500000" }),
    ];
    const [group] = selectCandidateGroups(rows, new Set(), OPTIONS);
    expect(group?.candidates.map((candidate) => [candidate.evidenceId, candidate.row.value])).toEqual([
      ["E1", "b"],
      ["E2", "c"],
      ["E3", "a"],
    ]);
    expect(group?.candidates.map((candidate) => candidate.direction)).toEqual([
      "underperforms",
      "outperforms",
      "outperforms",
    ]);
  });

  it("skips rows that a covering Insight already states", () => {
    const covered = new Set([coverageKeyOfRow(liftRow(), "outperforms")]);
    const groups = selectCandidateGroups([liftRow(), liftRow({ value: "other" })], covered, OPTIONS);
    expect(groups[0]?.candidates.map((candidate) => candidate.row.value)).toEqual(["other"]);
  });

  it("caps the rows per group and the groups per run, keeping the strongest", () => {
    const rows = [
      liftRow({ value: "weak", ciLow: "1.010000" }),
      liftRow({ value: "strong", ciLow: "3.000000" }),
      liftRow({ platformCode: "tiktok", value: "mid", ciLow: "2.000000" }),
    ];
    const capped = selectCandidateGroups(rows, new Set(), { maxPerGroup: 1, maxGroups: 1 });
    expect(capped).toHaveLength(1);
    expect(capped[0]?.candidates.map((candidate) => candidate.row.value)).toEqual(["strong"]);
  });

  it("cites each row by a stable lift id", () => {
    const [group] = selectCandidateGroups([liftRow()], new Set(), OPTIONS);
    expect(group?.candidates[0]?.liftId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
