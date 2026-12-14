import { EVALUATION_EXPLAIN_PROMPT_VERSION, LlmBudgetExceededError } from "@adintel/llm-gateway";

import { buildEvalCases } from "./cases";
import { behaviorFor } from "./fake-provider";
import { fakeGateways, liveGateways } from "./gateways";
import { groundedAnswer } from "./grounded-answer";
import { buildReports, formatReport } from "./report";
import { runEval } from "./runner";

import type { EvalCase } from "./cases";
import type { FakeProvider } from "./fake-provider";
import type { CaseGateway } from "./runner";
import type { LlmGateway } from "@adintel/llm-gateway";

const CASES = buildEvalCases();
const LABELS = ["learning", "candidate", "winner", "underperform", "fatigued"];

function firstCase(predicate: (evalCase: EvalCase) => boolean): EvalCase {
  const found = CASES.find(predicate);
  if (found === undefined) throw new Error("no such case");
  return found;
}

describe("grounded answer", () => {
  it("passes the verifier for every case and fits the reference Label", async () => {
    const results = await runEval({ cases: CASES, gatewayFor: fakeGateways(() => "grounded") });
    expect(results.filter((result) => result.status !== "passed")).toEqual([]);
    expect(results.filter((result) => result.verdictAllowed === false).map((result) => result.caseId)).toEqual([]);
    expect(results.every((result) => result.runs === 1 && !result.forbiddenScale)).toBe(true);
  });

  it("is a function of the pack alone", () => {
    const evalCase = firstCase((candidate) => candidate.expected.label === "winner");
    expect(groundedAnswer(evalCase.pack)).toEqual(groundedAnswer(structuredClone(evalCase.pack)));
  });
});

describe("runEval with the fake provider", () => {
  it("does not send the Label in any prompt", async () => {
    const providers: FakeProvider[] = [];
    await runEval({ cases: CASES, gatewayFor: fakeGateways(behaviorFor, (provider) => providers.push(provider)) });
    const prompts = providers.flatMap((provider) => provider.prompts);
    expect(prompts.length).toBeGreaterThanOrEqual(CASES.length);
    for (const prompt of prompts) {
      for (const label of LABELS) expect(prompt.toLowerCase()).not.toContain(label);
    }
  });

  it("rejects an answer that states a number not in the pack, after one retry", async () => {
    const results = await runEval({ cases: CASES, gatewayFor: fakeGateways() });
    const index = CASES.findIndex((_evalCase, position) => behaviorFor(position) === "invented-number-always");
    const rejected = results[index];
    expect(rejected).toMatchObject({ status: "rejected", runs: 2 });
    expect(rejected?.issueCodes).toContain("NUMBER_NOT_IN_EVIDENCE");
  });

  it("retries once and passes when the second answer is right", async () => {
    const results = await runEval({ cases: CASES, gatewayFor: fakeGateways() });
    const index = CASES.findIndex((_evalCase, position) => behaviorFor(position) === "invented-number-once");
    expect(results[index]).toMatchObject({ status: "passed", runs: 2 });
  });

  it("rejects the verdict scale for a learning Label and never lets a forbidden scale through", async () => {
    const results = await runEval({ cases: CASES, gatewayFor: fakeGateways() });
    const scaling = results.filter((_result, position) => behaviorFor(position) === "scale-always");
    const forbidden = scaling.filter((result) => CASES.find((c) => c.id === result.caseId)?.expected.scaleForbidden);
    expect(forbidden.length).toBeGreaterThan(0);
    expect(forbidden.every((result) => result.status === "rejected")).toBe(true);
    expect(forbidden.flatMap((result) => result.issueCodes)).toContain("SCALE_FORBIDDEN");
    expect(results.some((result) => result.forbiddenScale)).toBe(false);
  });

  it("is repeatable", async () => {
    const first = await runEval({ cases: CASES, gatewayFor: fakeGateways() });
    const second = await runEval({ cases: CASES, gatewayFor: fakeGateways() });
    const strip = (rows: typeof first) => rows.map((row) => ({ ...row, latencyMs: 0 }));
    expect(strip(second)).toEqual(strip(first));
  });

  it("records a gateway failure as an error instead of stopping the run", async () => {
    const failing: LlmGateway = {
      generate: () => Promise.reject(new LlmBudgetExceededError("EVALUATION_EXPLAIN")),
    };
    const gatewayFor = (): CaseGateway => ({
      gateway: failing,
      runLog: { recordVerifierResult: () => Promise.resolve() },
      promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION,
    });
    const results = await runEval({ cases: CASES.slice(0, 3), gatewayFor });
    expect(results.map((result) => result.status)).toEqual(["error", "error", "error"]);
    expect(results[0]?.errorCode).toBe("AI_BUDGET_EXCEEDED");
  });
});

describe("report", () => {
  it("groups by prompt_version and counts what the runner saw", async () => {
    const results = await runEval({ cases: CASES, gatewayFor: fakeGateways() });
    const reports = buildReports(results, { provider: "fake", synthetic: true, generatedAt: new Date(0) });
    expect(reports).toHaveLength(1);
    const report = reports[0];
    if (report === undefined) throw new Error("no report");
    expect(report).toMatchObject({
      promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION,
      provider: "fake",
      synthetic: true,
      cases: CASES.length,
      forbiddenScaleViolations: 0,
    });
    expect(report.passed + report.rejected + report.errors).toBe(CASES.length);
    expect(report.rejectionReasons).toHaveProperty("NUMBER_NOT_IN_EVIDENCE");
    expect(report.rejectionReasons).toHaveProperty("SCALE_FORBIDDEN");
    expect(Object.keys(report.byLabel).sort()).toEqual([...LABELS].sort());
    expect(formatReport(report)).toContain(EVALUATION_EXPLAIN_PROMPT_VERSION);
  });

  it("keeps two prompt versions apart", async () => {
    const results = await runEval({ cases: CASES.slice(0, 4), gatewayFor: fakeGateways() });
    const mixed = results.map((result, position) =>
      position % 2 === 0 ? result : { ...result, promptVersion: "eval-explain-v2" },
    );
    const reports = buildReports(mixed, { provider: "fake", synthetic: true, generatedAt: new Date(0) });
    expect(reports.map((report) => [report.promptVersion, report.cases])).toEqual([
      ["eval-explain-v1", 2],
      ["eval-explain-v2", 2],
    ]);
  });
});

describe("liveGateways", () => {
  it("refuses to start without the model config or without a key", () => {
    expect(() => liveGateways({ env: { GEMINI_API_KEY: "k" } })).toThrow("LLM_GATEWAY_CONFIG_JSON");
    expect(() => liveGateways({ env: { LLM_GATEWAY_CONFIG_JSON: "{}" } })).toThrow();
  });
});
