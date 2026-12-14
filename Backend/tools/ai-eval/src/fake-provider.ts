import { groundedAnswer, withInventedNumber, withScale } from "./grounded-answer";

import type { EvalCase } from "./cases";
import type { LlmProvider, LlmProviderAdapter, ProviderCallParams, ProviderCallResult } from "@adintel/llm-gateway";

// Ways the fake model can go wrong, so that the report has something to count. They stand for nothing real.
export const FAKE_BEHAVIORS = [
  "grounded",
  "invented-number-once",
  "invented-number-always",
  "scale-always",
  "malformed-once",
] as const;
export type FakeBehavior = (typeof FAKE_BEHAVIORS)[number];

// The fault plan of the fake provider: a fixed function of the case position, so two runs give the same report.
export function behaviorFor(index: number): FakeBehavior {
  if (index % 15 === 7) return "invented-number-always";
  if (index % 9 === 4) return "invented-number-once";
  if (index % 10 === 2) return "scale-always";
  if (index % 13 === 5) return "malformed-once";
  return "grounded";
}

const CHARS_PER_TOKEN = 4;

export class FakeProvider implements LlmProviderAdapter {
  readonly provider: LlmProvider = "gemini";
  readonly prompts: string[] = [];

  constructor(
    private readonly evalCase: EvalCase,
    private readonly behavior: FakeBehavior,
  ) {}

  call(params: ProviderCallParams): Promise<ProviderCallResult> {
    this.prompts.push(params.input.user);
    const attempt = this.prompts.length;
    const text = JSON.stringify(this.reply(attempt));
    const inputChars = (params.input.system?.length ?? 0) + params.input.user.length;
    return Promise.resolve({
      text,
      inputTokens: Math.ceil(inputChars / CHARS_PER_TOKEN),
      outputTokens: Math.ceil(text.length / CHARS_PER_TOKEN),
    });
  }

  private reply(attempt: number): unknown {
    const grounded = groundedAnswer(this.evalCase.pack);
    switch (this.behavior) {
      case "grounded":
        return grounded;
      case "invented-number-once":
        return attempt === 1 ? withInventedNumber(grounded) : grounded;
      case "invented-number-always":
        return withInventedNumber(grounded);
      case "scale-always":
        return withScale(grounded, this.evalCase.pack.facts[0]?.id ?? "E1");
      case "malformed-once":
        return attempt === 1 ? { verdict: "maybe" } : grounded;
    }
  }
}
