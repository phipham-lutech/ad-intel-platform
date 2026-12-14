import type { EvaluationForRecommendation } from "./recommendations.types";
import type { evidencePackV1 } from "@adintel/contracts";

export const EVIDENCE_PACK_SOURCE = Symbol("EVIDENCE_PACK_SOURCE");

export interface EvidencePackSource {
  packFor(evaluation: EvaluationForRecommendation): Promise<evidencePackV1.EvidencePack>;
}

export class EvidencePackUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidencePackUnavailableError";
  }
}

// Until the pack is assembled from real data (spec 12, data-core POST /internal/evidence-pack), no Recommendation can
// be made: guessing a pack would feed the model made-up facts. Tests and the eval tool supply their own source.
// Wiring the real source is tracked as DEF-080 in docs/backlog/deferred-issues.json.
export class UnavailableEvidencePackSource implements EvidencePackSource {
  packFor(): Promise<evidencePackV1.EvidencePack> {
    return Promise.reject(new EvidencePackUnavailableError("no Evidence Pack source is wired into this API yet"));
  }
}
