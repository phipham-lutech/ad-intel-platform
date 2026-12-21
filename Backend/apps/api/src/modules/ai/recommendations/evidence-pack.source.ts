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

// A source that never has a pack, for a module that has no data-core to ask: guessing a pack would feed the model
// made-up facts. The real source is DataCoreEvidencePackSource.
export class UnavailableEvidencePackSource implements EvidencePackSource {
  packFor(): Promise<evidencePackV1.EvidencePack> {
    return Promise.reject(new EvidencePackUnavailableError("no Evidence Pack source is wired into this API"));
  }
}
