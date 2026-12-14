import { verifyRecommendation } from "./recommendation-verifier";
import { exampleOutput, examplePack, packWithGates } from "./test-support";

import type { VerifierIssue } from "./recommendation-verifier";
import type { commonV1, llmRecommendationOutputV1 } from "@adintel/contracts";

type Output = llmRecommendationOutputV1.LlmRecommendationOutput;

const PACK = examplePack();
const ALL_PASS = packWithGates(PACK, { G3: true, G4: true });

function verify(raw: unknown, label: commonV1.Label = "candidate", pack = PACK) {
  return verifyRecommendation({ raw, pack, label });
}

function issuesOf(raw: unknown, label: commonV1.Label = "candidate", pack = PACK): VerifierIssue[] {
  const result = verify(raw, label, pack);
  return result.ok ? [] : [...result.issues];
}

function codesOf(raw: unknown, label: commonV1.Label = "candidate", pack = PACK): string[] {
  return issuesOf(raw, label, pack).map((issue) => issue.code);
}

function withClaim(text: string, ids: string[] = ["E2"]): Output {
  const base = exampleOutput();
  return { ...base, claims: [{ text_vi: text, evidence_ids: ids }] };
}

function scaleOutput(): Output {
  return {
    verdict: "scale",
    claims: [{ text_vi: "ROAS D7 đạt 0,42, cao hơn 78,5% Peer Group.", evidence_ids: ["E2"] }],
    counter_evidence: [{ text_vi: "Gia tốc ROAS D7 âm 0,012.", evidence_ids: ["E3"] }],
    actions: [{ action: "increase_budget", text_vi: "Tăng ngân sách từng bước.", evidence_ids: ["E2"] }],
  };
}

describe("verifyRecommendation", () => {
  it("passes the committed contract example for its own pack", () => {
    const result = verify(exampleOutput());
    expect(result.ok).toBe(true);
  });

  describe("json schema", () => {
    it("rejects anything that is not the output object", () => {
      expect(codesOf("hold")).toEqual(["SCHEMA_INVALID"]);
      expect(codesOf(null)).toEqual(["SCHEMA_INVALID"]);
      expect(codesOf([exampleOutput()])).toEqual(["SCHEMA_INVALID"]);
    });

    it("rejects an unknown verdict, an extra field and a lowercase evidence id", () => {
      expect(codesOf({ ...exampleOutput(), verdict: "double_down" })).toEqual(["SCHEMA_INVALID"]);
      expect(codesOf({ ...exampleOutput(), confidence: 0.9 })).toEqual(["SCHEMA_INVALID"]);
      const lowercase = { ...exampleOutput(), claims: [{ text_vi: "ROAS D7 đạt 0,42.", evidence_ids: ["e2"] }] };
      expect(codesOf(lowercase)).toEqual(["SCHEMA_INVALID"]);
    });

    it("names the offending path", () => {
      const [issue] = issuesOf({ ...exampleOutput(), verdict: "double_down" });
      expect(issue?.path).toBe("verdict");
    });
  });

  describe("evidence ids", () => {
    it("rejects an id that is not in the pack, in claims, counter evidence and actions", () => {
      const base = exampleOutput();
      const claims = { ...base, claims: [{ text_vi: "ROAS D7 đạt 0,42.", evidence_ids: ["E2", "E99"] }] };
      const counter = { ...base, counter_evidence: [{ text_vi: "Gate G3 chưa đạt.", evidence_ids: ["E98"] }] };
      const actions = {
        ...base,
        actions: [{ action: "keep_budget" as const, text_vi: "Giữ.", evidence_ids: ["E97"] }],
      };
      expect(issuesOf(claims).map((issue) => [issue.code, issue.path])).toEqual([
        ["UNKNOWN_EVIDENCE_ID", "claims[0].evidence_ids[1]"],
      ]);
      expect(issuesOf(counter).map((issue) => issue.path)).toEqual(["counter_evidence[0].evidence_ids[0]"]);
      expect(issuesOf(actions).map((issue) => issue.path)).toEqual(["actions[0].evidence_ids[0]"]);
    });

    it("accepts ids of facts, gates and insights", () => {
      const output = withClaim("Gate G3 chưa đạt, hook ugc_selfie có lift 1,85.", ["E7", "E10"]);
      expect(verify(output).ok).toBe(true);
    });

    it("rejects a text that names an evidence id the pack does not have", () => {
      expect(codesOf(withClaim("Theo E55, ROAS D7 đạt 0,42."))).toEqual(["UNKNOWN_EVIDENCE_MENTION"]);
    });

    it("rejects a text that names an evidence id its statement does not cite", () => {
      const issues = issuesOf(withClaim("Theo E7, ROAS D7 đạt 0,42.", ["E2"]));
      expect(issues.map((issue) => issue.code)).toEqual(["UNCITED_EVIDENCE_MENTION"]);
      expect(issues[0]?.message).toContain("E7");
      expect(verify(withClaim("Theo E2, ROAS D7 đạt 0,42.", ["E2"])).ok).toBe(true);
    });
  });

  describe("numbers", () => {
    it("rejects a number that is nowhere in the pack", () => {
      const issues = issuesOf(withClaim("ROAS D7 đạt 0,87, cao hơn 78,5% Peer Group."));
      expect(issues.map((issue) => issue.code)).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
      expect(issues[0]?.path).toBe("claims[0].text_vi");
      expect(issues[0]?.message).toContain("0,87");
    });

    it("rejects a number that is in the pack but not in the evidence the statement cites", () => {
      expect(codesOf(withClaim("Spend đạt 3.120,45 USD.", ["E2"]))).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
      expect(verify(withClaim("Spend đạt 3.120,45 USD.", ["E1"])).ok).toBe(true);
    });

    it("accepts figures rounded the way a person would write them", () => {
      for (const text of [
        "ROAS D7 đạt 0,42.",
        "ROAS D7 đạt 0.4210.",
        "ROAS D7 đạt 0,421.",
        "ROAS D7 đạt 42%.",
        "Cao hơn 78,5% Peer Group.",
        "Cao hơn 79% Peer Group.",
        "Cao hơn 78.5 phần trăm Peer Group.",
      ]) {
        expect(codesOf(withClaim(text))).toEqual([]);
      }
    });

    it("rejects a figure that rounds wrongly", () => {
      expect(codesOf(withClaim("ROAS D7 đạt 0,41."))).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
      expect(codesOf(withClaim("Cao hơn 80% Peer Group."))).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
    });

    it("ignores the minus sign so a fall can be written as a fall", () => {
      const output = {
        ...exampleOutput(),
        counter_evidence: [{ text_vi: "Gia tốc giảm 0,012.", evidence_ids: ["E3"] }],
      };
      expect(codesOf(output)).toEqual([]);
    });

    it("allows cohort age, the window length and dates that come from the pack", () => {
      const text = "Trong 14 ngày từ 29/11 đến 12/12, ROAS D7 đạt 0,42.";
      expect(codesOf(withClaim(text))).toEqual([]);
    });

    it("rejects a cohort age or a date the pack does not have", () => {
      expect(codesOf(withClaim("ROAS D30 đạt 0,42."))).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
      expect(new Set(codesOf(withClaim("Tính đến 05/12, ROAS D7 đạt 0,42.")))).toEqual(
        new Set(["NUMBER_NOT_IN_EVIDENCE"]),
      );
      expect(codesOf(withClaim("Tính đến 2026-12-05, ROAS D7 đạt 0,42."))).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
      expect(codesOf(withClaim("Tính đến 2026-12-12, ROAS D7 đạt 0,42."))).toEqual([]);
    });

    it("does not let a day and a month from two different pack dates pass as a date", () => {
      const issues = issuesOf(withClaim("Tính đến 29/12, ROAS D7 đạt 0,42."));
      expect(issues.map((issue) => issue.code)).toContain("NUMBER_NOT_IN_EVIDENCE");
      expect(issues.some((issue) => issue.message.includes('"29"'))).toBe(true);
    });

    it("checks each end of a range, a ratio and a multiplier against the cited evidence", () => {
      for (const text of [
        "ROAS D7 đạt 0,42, tăng 12-14%.",
        "ROAS D7 gấp 11/12 lần.",
        "ROAS D7 tăng 3-5 lần.",
        "CPI giảm x3 lần.",
      ]) {
        expect(codesOf(withClaim(text))).toContain("NUMBER_NOT_IN_EVIDENCE");
      }
    });

    it("checks the numbers in counter evidence and actions as well", () => {
      const base = exampleOutput();
      const counter = { ...base, counter_evidence: [{ text_vi: "Cần 900 install.", evidence_ids: ["E7"] }] };
      const actions = {
        ...base,
        actions: [{ action: "keep_budget" as const, text_vi: "Giữ 55 USD.", evidence_ids: ["E2"] }],
      };
      expect(issuesOf(counter).map((issue) => issue.path)).toEqual(["counter_evidence[0].text_vi"]);
      expect(issuesOf(actions).map((issue) => issue.path)).toEqual(["actions[0].text_vi"]);
    });

    it("matches gate thresholds and observed values", () => {
      expect(codesOf(withClaim("Gate G3 cần 400 install.", ["E7"]))).toEqual([]);
      expect(codesOf(withClaim("Gate G4 đạt 76,25 trên ngưỡng 82.", ["E8"]))).toEqual([]);
    });
  });

  describe("counter evidence and claims", () => {
    it("requires at least one counter evidence unless the verdict is insufficient_evidence", () => {
      const none = { ...exampleOutput(), counter_evidence: [] };
      expect(codesOf(none)).toEqual(["COUNTER_EVIDENCE_REQUIRED"]);
      const insufficient = { verdict: "insufficient_evidence", claims: [], counter_evidence: [], actions: [] };
      expect(verify(insufficient).ok).toBe(true);
    });

    it("requires a claim for any verdict other than insufficient_evidence", () => {
      expect(codesOf({ ...exampleOutput(), claims: [] })).toEqual(["CLAIMS_REQUIRED"]);
    });
  });

  describe("scale is forbidden", () => {
    it("when the Label is learning or underperform", () => {
      for (const label of ["learning", "underperform"] as const) {
        expect(codesOf(scaleOutput(), label, ALL_PASS)).toContain("SCALE_FORBIDDEN");
      }
    });

    it("when a gate other than G5 failed", () => {
      const issues = issuesOf(scaleOutput(), "winner", PACK);
      expect(issues.map((issue) => issue.code)).toContain("SCALE_FORBIDDEN");
      expect(issues.find((issue) => issue.code === "SCALE_FORBIDDEN")?.message).toContain("G3");
    });

    it("but not when only G5 failed or every gate passed, for any other Label", () => {
      const onlyG5 = packWithGates(ALL_PASS, { G5: false });
      for (const label of ["winner", "candidate", "fatigued"] as const) {
        expect(codesOf(scaleOutput(), label, ALL_PASS)).toEqual([]);
        expect(codesOf(scaleOutput(), label, onlyG5)).toEqual([]);
      }
    });

    it("also blocks raising the budget under a verdict that is not scale", () => {
      const output = { ...scaleOutput(), verdict: "hold" as const };
      expect(codesOf(output, "learning", ALL_PASS)).toEqual(["SCALE_FORBIDDEN"]);
      expect(issuesOf(output, "learning", ALL_PASS)[0]?.path).toBe("actions[0].action");
    });

    it("never says which Label caused the refusal", () => {
      const [issue] = issuesOf(scaleOutput(), "learning", ALL_PASS);
      expect(issue?.message.toLowerCase()).not.toMatch(/learning|candidate|winner|underperform|fatigued|label/);
    });
  });

  it("reports every problem at once, schema errors alone", () => {
    const output = {
      verdict: "scale",
      claims: [{ text_vi: "ROAS D7 đạt 0,87.", evidence_ids: ["E99"] }],
      counter_evidence: [],
      actions: [],
    };
    expect(codesOf(output, "learning", ALL_PASS).sort()).toEqual([
      "COUNTER_EVIDENCE_REQUIRED",
      "NUMBER_NOT_IN_EVIDENCE",
      "SCALE_FORBIDDEN",
      "UNKNOWN_EVIDENCE_ID",
    ]);
  });
});
