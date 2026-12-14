import { selectCandidateGroups } from "./candidates";
import { draft, liftRow, weakLiftRow } from "./testing/fixtures";
import { verifyInsightDrafts } from "./verifier";

const [group] = selectCandidateGroups(
  [
    liftRow(),
    liftRow({ cohortAge: "d14", lift: "1.310000", ciLow: "1.020000", ciHigh: "1.680000" }),
    weakLiftRow(),
    liftRow({ attribute: "hook_seconds", value: "1.5" }),
  ],
  new Set(),
  { maxPerGroup: 10, maxGroups: 5 },
);
const candidates = group?.candidates ?? [];

function idOf(value: string, cohortAge = "d7"): string {
  return candidates.find((c) => c.row.value === value && c.row.cohortAge === cohortAge)?.evidenceId ?? "E99";
}

function issuesOf(output: unknown): { code: string; path: string }[] {
  const outcome = verifyInsightDrafts(output, candidates);
  return outcome.ok ? [] : outcome.issues.map(({ code, path }) => ({ code, path }));
}

describe("verifyInsightDrafts", () => {
  const question = idOf("question");

  it("accepts no drafts at all", () => {
    expect(verifyInsightDrafts({ insights: [] }, candidates).ok).toBe(true);
  });

  it("accepts a draft whose numbers come from the cited rows", () => {
    const text = "Creative có Hook dạng question có Lift 1,42 (khoảng 1,05 đến 1,92), 34 Creative có và 112 không có.";
    const outcome = verifyInsightDrafts({ insights: [draft({ evidence_ids: [question], text_vi: text })] }, candidates);
    expect(outcome.ok).toBe(true);
  });

  it("accepts a Win Rate written as a percentage, a rounded figure and the neutral Lift 1", () => {
    const text = "Win Rate 32,4% so với 22,8%, Lift 1,4 và khoảng tin cậy nằm trên 1 ở D7.";
    expect(issuesOf({ insights: [draft({ evidence_ids: [question], text_vi: text })] })).toEqual([]);
  });

  it("accepts a number carried by the attribute value", () => {
    const text = "Hook kéo dài 1,5 giây có Lift 1,42.";
    const id = idOf("1.5");
    const output = {
      insights: [draft({ attribute: "hook_seconds", value: "1.5", evidence_ids: [id], text_vi: text })],
    };
    expect(issuesOf(output)).toEqual([]);
  });

  it("accepts a cohort age and a mention that belong to the cited rows", () => {
    const text = `Ở D7 và D14, ${question} có Lift 1,42 và 1,31.`;
    const output = { insights: [draft({ evidence_ids: [question, idOf("question", "d14")], text_vi: text })] };
    expect(issuesOf(output)).toEqual([]);
  });

  it("refuses JSON that is not the contract shape", () => {
    expect(issuesOf({ insights: [{ ...draft(), extra: 1 }] }).map((i) => i.code)).toContain("SCHEMA_INVALID");
    expect(issuesOf({ insights: [draft({ statement_code: "something_else" })] })[0]?.code).toBe("SCHEMA_INVALID");
    expect(issuesOf({ insights: [draft({ evidence_ids: [] })] })[0]?.code).toBe("SCHEMA_INVALID");
    expect(issuesOf("nope")[0]?.code).toBe("SCHEMA_INVALID");
  });

  it("refuses an evidence id the prompt never had", () => {
    expect(issuesOf({ insights: [draft({ evidence_ids: ["E42"] })] })).toContainEqual({
      code: "UNKNOWN_EVIDENCE_ID",
      path: "insights[0].evidence_ids[0]",
    });
  });

  it("refuses a draft about another attribute value than the one it cites", () => {
    const output = { insights: [draft({ value: "demo", evidence_ids: [question] })] };
    expect(issuesOf(output)).toContainEqual({ code: "EVIDENCE_MISMATCH", path: "insights[0].evidence_ids" });
    const other = { insights: [draft({ attribute: "cta", evidence_ids: [question] })] };
    expect(issuesOf(other).map((i) => i.code)).toContain("EVIDENCE_MISMATCH");
  });

  it("refuses a direction the cited row does not have", () => {
    const output = { insights: [draft({ statement_code: "attribute_value_underperforms", evidence_ids: [question] })] };
    expect(issuesOf(output)).toContainEqual({ code: "DIRECTION_MISMATCH", path: "insights[0].statement_code" });
    const weak = idOf("text_overlay");
    const flipped = { insights: [draft({ attribute: "hook_type", value: "text_overlay", evidence_ids: [weak] })] };
    expect(issuesOf(flipped).map((i) => i.code)).toContain("DIRECTION_MISMATCH");
  });

  it.each([
    ["a number that is in no row", "Lift 1,87 so với Creative không có."],
    ["a computed difference", "Lift cao hơn 42% so với Creative không có."],
    ["a count of the other row's sample", "Có 35 Creative có value này."],
    ["a cohort age that is not cited", "Ở D30 Lift là 1,42."],
    ["a date that is not the day of the evidence", "Tính đến ngày 2026-11-02 Lift là 1,42."],
  ])("refuses %s", (_name, text) => {
    const issues = issuesOf({ insights: [draft({ evidence_ids: [question], text_vi: text })] });
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.code === "NUMBER_NOT_IN_EVIDENCE")).toBe(true);
  });

  it("refuses an evidence id named in the text but not cited, or not in the prompt", () => {
    const other = candidates.find((candidate) => candidate.evidenceId !== question)?.evidenceId ?? "E99";
    const uncited = issuesOf({
      insights: [draft({ evidence_ids: [question], text_vi: `Theo ${other}, Lift là 1,42.` })],
    });
    expect(uncited.map((i) => i.code)).toContain("UNCITED_EVIDENCE_MENTION");
    const unknown = issuesOf({ insights: [draft({ evidence_ids: [question], text_vi: "Theo E77, Lift là 1,42." })] });
    expect(unknown.map((i) => i.code)).toContain("UNKNOWN_EVIDENCE_MENTION");
  });

  it("checks the text of every draft against its own citations", () => {
    const output = {
      insights: [
        draft({ evidence_ids: [question] }),
        draft({
          attribute: "hook_type",
          value: "text_overlay",
          statement_code: "attribute_value_underperforms",
          evidence_ids: [idOf("text_overlay")],
          text_vi: "Lift 1,42.",
        }),
      ],
    };
    expect(issuesOf(output)).toEqual([{ code: "NUMBER_NOT_IN_EVIDENCE", path: "insights[1].text_vi" }]);
  });
});
