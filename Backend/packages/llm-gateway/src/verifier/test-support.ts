import { readFileSync } from "node:fs";
import path from "node:path";

import { evidencePackV1, llmRecommendationOutputV1 } from "@adintel/contracts";

import type { commonV1 } from "@adintel/contracts";

const EXAMPLES = path.resolve(__dirname, "../../../../contracts/schemas/examples");

function readExample(file: string): { valid: Record<string, unknown> } {
  return JSON.parse(readFileSync(path.join(EXAMPLES, file), "utf8")) as { valid: Record<string, unknown> };
}

// The committed contract example: a campaign pack where G1, G2 and G5 pass and G3, G4 fail.
export function examplePack(): evidencePackV1.EvidencePack {
  return evidencePackV1.EvidencePack.parse(
    readExample("evidence-pack.v1/EvidencePack.examples.json").valid.campaign_pack,
  );
}

// The committed contract example answer for that pack: verdict hold, every number taken from E2 and E3.
export function exampleOutput(): llmRecommendationOutputV1.LlmRecommendationOutput {
  return llmRecommendationOutputV1.LlmRecommendationOutput.parse(
    readExample("llm-recommendation-output.v1/LlmRecommendationOutput.examples.json").valid.hold,
  );
}

export function packWithGates(
  pack: evidencePackV1.EvidencePack,
  passed: Partial<Record<commonV1.GateCode, boolean>>,
): evidencePackV1.EvidencePack {
  return {
    ...pack,
    gates: pack.gates.map((gate) => ({ ...gate, passed: passed[gate.gate] ?? gate.passed })),
  };
}
