import { buildEvaluationExplainPrompt, EVALUATION_EXPLAIN_PROMPT_VERSION } from "./recommendation-prompt";
import { examplePack } from "./test-support";

const LABELS = ["learning", "candidate", "winner", "underperform", "fatigued"];

describe("buildEvaluationExplainPrompt", () => {
  const prompt = buildEvaluationExplainPrompt(examplePack());

  it("matches the committed snapshot", () => {
    expect(EVALUATION_EXPLAIN_PROMPT_VERSION).toBe("eval-explain-v1");
    expect({ system: prompt.system, user: prompt.user }).toMatchSnapshot();
  });

  it("never mentions a Label, so the model cannot echo one", () => {
    const text = `${prompt.system ?? ""}\n${prompt.user}`.toLowerCase();
    for (const label of LABELS) expect(text).not.toContain(label);
    expect(text).not.toMatch(/\blabel\b/);
  });

  it("carries the facts, the gates and the insights of the pack under their evidence ids", () => {
    const evidence = JSON.parse(prompt.user.slice(prompt.user.indexOf("{"))) as {
      facts: { id: string }[];
      gates: { id: string }[];
      insights: { id: string }[];
    };
    expect(evidence.facts.map((fact) => fact.id)).toEqual(["E1", "E2", "E3", "E4"]);
    expect(evidence.gates.map((gate) => gate.id)).toEqual(["E5", "E6", "E7", "E8", "E9"]);
    expect(evidence.insights.map((insight) => insight.id)).toEqual(["E10"]);
  });

  it("leaves out ids and hashes that only waste tokens", () => {
    expect(prompt.user).not.toContain("evidence_pack_hash");
    expect(prompt.user).not.toContain("0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d");
    expect(prompt.user).not.toContain("subject_id");
    expect(prompt.user).not.toContain("insight_id");
    expect(prompt.user).not.toContain("4fc2a05c-7b6e-4d9f-9abb-5c6d7e8f90a1");
  });

  it("is the same text for the same pack every time", () => {
    expect(buildEvaluationExplainPrompt(examplePack())).toEqual(prompt);
  });
});
