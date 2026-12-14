import { explainEvaluation } from "./explain-evaluation";
import { exampleOutput, examplePack, packWithGates } from "./test-support";
import { DefaultLlmGateway } from "../gateway";
import { InMemoryLlmLedger } from "../memory-ledger";
import { TEST_CONFIG } from "../test-support";

import type { ProviderCallParams, ProviderCallResult, LlmProviderAdapter, LlmProvider } from "../types";
import type { commonV1 } from "@adintel/contracts";

class ScriptedAdapter implements LlmProviderAdapter {
  readonly calls: ProviderCallParams[] = [];

  constructor(
    readonly provider: LlmProvider,
    private readonly replies: unknown[],
  ) {}

  call(params: ProviderCallParams): Promise<ProviderCallResult> {
    this.calls.push(params);
    const reply = this.replies.shift();
    return Promise.resolve({ text: JSON.stringify(reply), inputTokens: 1200, outputTokens: 300 });
  }
}

function setup(replies: unknown[]) {
  const gemini = new ScriptedAdapter("gemini", replies);
  const ledger = new InMemoryLlmLedger();
  ledger.setDailyLimit("EVALUATION_EXPLAIN", "10");
  const gateway = new DefaultLlmGateway({
    config: TEST_CONFIG,
    adapters: [gemini, new ScriptedAdapter("openai", [])],
    runs: ledger,
    budgets: ledger,
  });
  return { gemini, ledger, gateway };
}

function run(replies: unknown[], label: commonV1.Label, pack = examplePack()) {
  const { gemini, ledger, gateway } = setup(replies);
  const result = explainEvaluation({ gateway, runLog: gateway, pack, label });
  return { gemini, ledger, result };
}

const HALLUCINATED = {
  ...exampleOutput(),
  claims: [{ text_vi: "ROAS D7 đạt 0,87, cao hơn 78,5% Peer Group.", evidence_ids: ["E2"] }],
};

const SCALE = {
  verdict: "scale",
  claims: [{ text_vi: "ROAS D7 đạt 0,42, cao hơn 78,5% Peer Group.", evidence_ids: ["E2"] }],
  counter_evidence: [{ text_vi: "Gia tốc ROAS D7 âm 0,012.", evidence_ids: ["E3"] }],
  actions: [{ action: "keep_budget", text_vi: "Giữ ngân sách.", evidence_ids: ["E2"] }],
};

describe("explainEvaluation", () => {
  it("returns a passing answer after one call", async () => {
    const { gemini, ledger, result } = run([exampleOutput()], "candidate");
    const outcome = await result;
    expect(outcome.status).toBe("passed");
    expect(gemini.calls).toHaveLength(1);
    expect(ledger.runs.map((stored) => stored.verifierResult)).toEqual(["passed"]);
  });

  it("retries once with the errors and accepts a corrected answer", async () => {
    const { gemini, ledger, result } = run([HALLUCINATED, exampleOutput()], "candidate");
    const outcome = await result;
    expect(outcome.status).toBe("passed");
    expect(gemini.calls).toHaveLength(2);
    expect(gemini.calls[1]?.input.user).toContain("rejected by the verifier");
    expect(gemini.calls[1]?.input.user).toContain("0,87");
    expect(ledger.runs.map((stored) => stored.verifierResult)).toEqual(["rejected", "passed"]);
    expect(outcome.usages).toHaveLength(2);
  });

  it("rejects an answer with a number that is not in the pack after one retry, and stops there", async () => {
    const { gemini, ledger, result } = run([HALLUCINATED, HALLUCINATED, exampleOutput()], "candidate");
    const outcome = await result;
    expect(outcome.status).toBe("rejected");
    if (outcome.status !== "rejected") return;
    expect(outcome.issues.map((issue) => issue.code)).toEqual(["NUMBER_NOT_IN_EVIDENCE"]);
    expect(gemini.calls).toHaveLength(2);
    expect(ledger.runs.map((stored) => stored.verifierResult)).toEqual(["rejected", "rejected"]);
    expect(outcome.usage.runId).toBe(ledger.runs[1]?.id);
  });

  it("rejects verdict scale for an Evaluation whose Label is learning", async () => {
    const pack = packWithGates(examplePack(), { G3: true, G4: true });
    const { gemini, result } = run([SCALE, SCALE], "learning", pack);
    const outcome = await result;
    expect(outcome.status).toBe("rejected");
    if (outcome.status !== "rejected") return;
    expect(outcome.issues.map((issue) => issue.code)).toEqual(["SCALE_FORBIDDEN"]);
    expect(gemini.calls).toHaveLength(2);
  });

  it("treats a malformed answer as a verifier problem to retry, not a provider failure", async () => {
    const { gemini, result } = run(["not an object", exampleOutput()], "candidate");
    const outcome = await result;
    expect(outcome.status).toBe("passed");
    expect(gemini.calls).toHaveLength(2);
  });

  it("never sends the Label to the model, in the first call or in the retry", async () => {
    for (const label of ["learning", "candidate", "winner", "underperform", "fatigued"] as const) {
      const { gemini, result } = run([SCALE, SCALE], label, packWithGates(examplePack(), { G3: true, G4: true }));
      await result;
      for (const call of gemini.calls) {
        const sent = `${call.input.system ?? ""}\n${call.input.user}`.toLowerCase();
        expect(sent).not.toContain(label);
      }
    }
  });

  it("sends the pack hash to the gateway so ai_runs can group by pack", async () => {
    const { ledger, result } = run([exampleOutput()], "candidate");
    await result;
    expect(ledger.runs[0]?.evidencePackHash).toBe(examplePack().evidence_pack_hash);
  });

  it("lets a gateway error through instead of calling it a rejection", async () => {
    const ledger = new InMemoryLlmLedger();
    const gateway = new DefaultLlmGateway({
      config: TEST_CONFIG,
      adapters: [new ScriptedAdapter("gemini", []), new ScriptedAdapter("openai", [])],
      runs: ledger,
      budgets: ledger,
    });
    await expect(
      explainEvaluation({ gateway, runLog: gateway, pack: examplePack(), label: "winner" }),
    ).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" });
  });
});
