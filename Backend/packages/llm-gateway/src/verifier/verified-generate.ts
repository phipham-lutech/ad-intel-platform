import type { VerifierResult } from "../ledger";
import type { LlmGateway, LlmGenerateRequest, LlmUsage } from "../types";
import type { VerifierIssue } from "./recommendation-verifier";

// Spec 12: a wrong answer is retried once with the errors, then dropped.
export const MAX_VERIFIER_RETRIES = 1;

// Records, per ai_runs row, whether the verifier accepted what that run returned (FR-AI-05 rejection rate).
export interface VerifierRunLog {
  recordVerifierResult(runId: string, result: VerifierResult): Promise<void>;
}

export type VerifyOutcome<T> =
  { readonly ok: true; readonly output: T } | { readonly ok: false; readonly issues: readonly VerifierIssue[] };

export interface VerifiedGenerateOptions<T> {
  readonly gateway: LlmGateway;
  readonly runLog: VerifierRunLog;
  readonly request: LlmGenerateRequest<unknown>;
  readonly verify: (raw: unknown) => VerifyOutcome<T>;
  readonly retryNotice: (issues: readonly VerifierIssue[]) => string;
}

export type VerifiedGenerateResult<T> =
  | { readonly status: "passed"; readonly output: T; readonly usage: LlmUsage; readonly usages: readonly LlmUsage[] }
  | {
      readonly status: "rejected";
      readonly issues: readonly VerifierIssue[];
      readonly usage: LlmUsage;
      readonly usages: readonly LlmUsage[];
    };

// Gateway errors (budget, provider down) are not verifier outcomes and are thrown as they are.
export async function generateVerified<T>(options: VerifiedGenerateOptions<T>): Promise<VerifiedGenerateResult<T>> {
  const usages: LlmUsage[] = [];
  let request = options.request;
  for (let attempt = 0; ; attempt += 1) {
    const generated = await options.gateway.generate(request);
    usages.push(generated.usage);
    const outcome = options.verify(generated.output);
    if (outcome.ok) {
      await options.runLog.recordVerifierResult(generated.usage.runId, "passed");
      return { status: "passed", output: outcome.output, usage: generated.usage, usages };
    }
    await options.runLog.recordVerifierResult(generated.usage.runId, "rejected");
    if (attempt >= MAX_VERIFIER_RETRIES) {
      return { status: "rejected", issues: outcome.issues, usage: generated.usage, usages };
    }
    request = {
      ...options.request,
      input: {
        ...options.request.input,
        user: `${options.request.input.user}\n\n${options.retryNotice(outcome.issues)}`,
      },
    };
  }
}
