import { loadFixtureEvaluations } from "./fixtures";
import { fatigueSignal, gateFlags, labelOf, referenceLabel } from "./reference-label";

const FIXTURE_EVALUATIONS = loadFixtureEvaluations();

describe("golden fixtures", () => {
  it("offers fifteen hand-checked Evaluations across the three fixtures", () => {
    expect(FIXTURE_EVALUATIONS.length).toBe(15);
    expect(new Set(FIXTURE_EVALUATIONS.map((evaluation) => evaluation.fixture))).toEqual(
      new Set(["peer-group-under-5", "fatigued-three-days", "creative-platform-only"]),
    );
  });

  it.each(
    FIXTURE_EVALUATIONS.map(
      (evaluation) => [`${evaluation.fixture}/${evaluation.step ?? "-"}/${evaluation.subject}`, evaluation] as const,
    ),
  )("reference rules reproduce the gates and the Label of %s", (_name, evaluation) => {
    const gates = gateFlags(evaluation.gateInputs, evaluation.thresholds);
    expect(gates).toEqual(evaluation.expectedGates);
    expect(labelOf(evaluation, gates)).toBe(evaluation.expectedLabel);
  });
});

describe("fatigueSignal", () => {
  const series = (roas: string[], spend: string[]) =>
    roas.map((roasD7, index) => ({ date: `2026-12-0${String(index + 1)}`, roasD7, spendUsd: spend[index] ?? "0" }));

  it("counts consecutive negative accelerations ending on the last day", () => {
    const rising = series(["1.00", "1.10", "1.22", "1.32", "1.40", "1.44"], ["5", "6", "7", "8", "9", "10"]);
    expect(fatigueSignal(rising)).toEqual({ negativeDays: 3, spendNeverFell: true });
  });

  it("does not count across a day where acceleration was not negative", () => {
    const wobble = series(["1.00", "1.10", "1.30", "1.40", "1.45"], ["5", "6", "7", "8", "9"]);
    expect(fatigueSignal(wobble).negativeDays).toBe(2);
  });

  it("notes a day where Spend fell inside the streak", () => {
    const falling = series(["1.00", "1.10", "1.22", "1.32", "1.40", "1.44"], ["5", "6", "7", "6", "9", "10"]);
    expect(fatigueSignal(falling).spendNeverFell).toBe(false);
  });
});

describe("referenceLabel", () => {
  const base = {
    previousLabel: null,
    gates: { g1_days: true, g2_spend: true, g3_installs: true, g4_trust: true, g5_stability: true },
    score: "80",
    goodScore: "70",
    peerSize: 10,
    peerGroupMinSize: 5,
    platformOnly: false,
    negativeAccelerationDays: 0,
    spendNeverFell: true,
  } as const;

  it("is learning for a small Peer Group whatever the gates say", () => {
    expect(referenceLabel({ ...base, peerSize: 4, score: null })).toBe("learning");
  });

  it("walks the spec order: learning, winner, candidate, underperform", () => {
    expect(referenceLabel({ ...base, gates: { ...base.gates, g2_spend: false } })).toBe("learning");
    expect(referenceLabel(base)).toBe("winner");
    expect(referenceLabel({ ...base, gates: { ...base.gates, g4_trust: false } })).toBe("candidate");
    expect(referenceLabel({ ...base, gates: { ...base.gates, g5_stability: false }, score: "60" })).toBe(
      "underperform",
    );
  });

  it("caps a platform-only winner at candidate", () => {
    expect(referenceLabel({ ...base, platformOnly: true })).toBe("candidate");
  });

  it("turns a winner into fatigued after three falling days with Spend not falling", () => {
    const fatigued = { ...base, previousLabel: "winner", negativeAccelerationDays: 3 } as const;
    expect(referenceLabel(fatigued)).toBe("fatigued");
    expect(referenceLabel({ ...fatigued, spendNeverFell: false })).toBe("winner");
  });

  it("lets a fatigued subject recover, drop or stay", () => {
    const fatigued = { ...base, previousLabel: "fatigued" } as const;
    expect(referenceLabel(fatigued)).toBe("winner");
    expect(referenceLabel({ ...fatigued, negativeAccelerationDays: 3 })).toBe("fatigued");
    expect(referenceLabel({ ...fatigued, negativeAccelerationDays: 3, score: "60" })).toBe("underperform");
  });
});
