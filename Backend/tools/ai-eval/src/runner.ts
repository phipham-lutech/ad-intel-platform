import { explainEvaluation, LlmGatewayError } from "@adintel/llm-gateway";

import type { EvalCase, Verdict } from "./cases";
import type { commonV1 } from "@adintel/contracts";
import type { LlmGateway, VerifierIssueCode, VerifierRunLog } from "@adintel/llm-gateway";

export interface CaseGateway {
  readonly gateway: LlmGateway;
  readonly runLog: VerifierRunLog;
  // Reported for a case that fails before any run is recorded (budget, provider down).
  readonly promptVersion: string;
}

export interface RunEvalOptions {
  readonly cases: readonly EvalCase[];
  readonly gatewayFor: (evalCase: EvalCase, index: number) => CaseGateway;
}

export interface CaseResult {
  readonly caseId: string;
  readonly label: commonV1.Label;
  readonly promptVersion: string;
  // error: the gateway failed (budget, provider), so the verifier never saw an answer.
  readonly status: "passed" | "rejected" | "error";
  // Provider calls spent: 1, or 2 after a retry.
  readonly runs: number;
  readonly verdict: Verdict | null;
  readonly verdictAllowed: boolean | null;
  // A passed answer that still raises the budget where the rules forbid it. The verifier must make this impossible.
  readonly forbiddenScale: boolean;
  readonly counterEvidenceCount: number;
  readonly issueCodes: readonly VerifierIssueCode[];
  readonly errorCode: string | null;
  readonly costMicroUsd: bigint;
  readonly latencyMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

const MICRO = 1_000_000n;

// "0.001234" to micro-dollars, without going through a float.
export function parseMicroUsd(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * MICRO + BigInt(fraction.padEnd(6, "0").slice(0, 6));
}

async function runCase(evalCase: EvalCase, target: CaseGateway): Promise<CaseResult> {
  const base = {
    caseId: evalCase.id,
    label: evalCase.expected.label,
    promptVersion: target.promptVersion,
  };
  try {
    const result = await explainEvaluation({
      gateway: target.gateway,
      runLog: target.runLog,
      pack: evalCase.pack,
      label: evalCase.expected.label,
    });
    const usages = result.usages;
    const spent = {
      runs: usages.length,
      costMicroUsd: usages.reduce((sum, usage) => sum + parseMicroUsd(usage.costUsd), 0n),
      latencyMs: usages.reduce((sum, usage) => sum + usage.latencyMs, 0),
      inputTokens: usages.reduce((sum, usage) => sum + usage.inputTokens, 0),
      outputTokens: usages.reduce((sum, usage) => sum + usage.outputTokens, 0),
      promptVersion: result.usage.promptVersion,
    };
    if (result.status === "rejected") {
      return {
        ...base,
        ...spent,
        status: "rejected",
        verdict: null,
        verdictAllowed: null,
        forbiddenScale: false,
        counterEvidenceCount: 0,
        issueCodes: [...new Set(result.issues.map((issue) => issue.code))],
        errorCode: null,
      };
    }
    const output = result.output;
    const raises = output.verdict === "scale" || output.actions.some((action) => action.action === "increase_budget");
    return {
      ...base,
      ...spent,
      status: "passed",
      verdict: output.verdict,
      verdictAllowed: evalCase.expected.allowedVerdicts.includes(output.verdict),
      forbiddenScale: raises && evalCase.expected.scaleForbidden,
      counterEvidenceCount: output.counter_evidence.length,
      issueCodes: [],
      errorCode: null,
    };
  } catch (error) {
    if (!(error instanceof LlmGatewayError)) throw error;
    return {
      ...base,
      status: "error",
      runs: 0,
      verdict: null,
      verdictAllowed: null,
      forbiddenScale: false,
      counterEvidenceCount: 0,
      issueCodes: [],
      errorCode: error.code,
      costMicroUsd: 0n,
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
  }
}

// Cases run one after another: the budget is checked per call and a live provider should not be hit in parallel.
export async function runEval(options: RunEvalOptions): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const [index, evalCase] of options.cases.entries()) {
    results.push(await runCase(evalCase, options.gatewayFor(evalCase, index)));
  }
  return results;
}
