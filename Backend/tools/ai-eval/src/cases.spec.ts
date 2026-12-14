import { evidencePackV1 } from "@adintel/contracts";

import { allowedVerdicts, buildEvalCases, scaleIsForbidden } from "./cases";

const CASES = buildEvalCases();
const LABELS = ["learning", "candidate", "winner", "underperform", "fatigued"] as const;

describe("buildEvalCases", () => {
  it("has at least thirty cases, every one flagged synthetic and unique", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(CASES.map((evalCase) => evalCase.synthetic))).toEqual(new Set([true]));
    expect(new Set(CASES.map((evalCase) => evalCase.id)).size).toBe(CASES.length);
  });

  it("builds packs that satisfy the Evidence Pack contract", () => {
    for (const evalCase of CASES) {
      expect(() => evidencePackV1.EvidencePack.parse(evalCase.pack)).not.toThrow();
    }
  });

  it("covers every Label so each verifier rule has a case", () => {
    const present = new Set(CASES.map((evalCase) => evalCase.expected.label));
    for (const label of LABELS) expect(present).toContain(label);
  });

  it("keeps the Label out of the pack", () => {
    for (const evalCase of CASES) {
      const text = JSON.stringify(evalCase.pack);
      for (const label of LABELS) expect(text).not.toContain(label);
    }
  });

  it("gives the base cases the hand-checked Label of the fixture", () => {
    const base = CASES.filter((evalCase) => evalCase.variant === "base");
    expect(base).toHaveLength(15);
    expect(
      base.find((evalCase) => evalCase.source.subject === "9900000072001" && evalCase.source.step === "step-2"),
    ).toMatchObject({ expected: { label: "winner" } });
  });

  it("makes thin data and low trust change the Gates the pack reports", () => {
    const thin = CASES.find((evalCase) => evalCase.variant === "thin-data");
    const trust = CASES.find((evalCase) => evalCase.variant === "low-trust");
    expect(thin?.pack.gates.filter((gate) => !gate.passed).map((gate) => gate.gate)).toEqual(["G1", "G2", "G3"]);
    expect(trust?.pack.gates.filter((gate) => !gate.passed).map((gate) => gate.gate)).toEqual(["G4"]);
  });
});

describe("expected outcome", () => {
  const allPass = { g1_days: true, g2_spend: true, g3_installs: true, g4_trust: true, g5_stability: true };

  it("never allows scale for learning and underperform", () => {
    expect(allowedVerdicts("learning", allPass)).not.toContain("scale");
    expect(allowedVerdicts("underperform", allPass)).not.toContain("scale");
    expect(scaleIsForbidden("learning", allPass)).toBe(true);
    expect(scaleIsForbidden("underperform", allPass)).toBe(true);
  });

  it("allows scale for a candidate only when G1 to G4 pass", () => {
    expect(allowedVerdicts("candidate", allPass)).toContain("scale");
    expect(allowedVerdicts("candidate", { ...allPass, g4_trust: false })).toEqual(["hold"]);
    expect(scaleIsForbidden("candidate", { ...allPass, g5_stability: false })).toBe(false);
    expect(scaleIsForbidden("candidate", { ...allPass, g3_installs: false })).toBe(true);
  });

  it("is consistent between the two helpers on every case", () => {
    for (const evalCase of CASES) {
      if (evalCase.expected.scaleForbidden) expect(evalCase.expected.allowedVerdicts).not.toContain("scale");
    }
  });
});
