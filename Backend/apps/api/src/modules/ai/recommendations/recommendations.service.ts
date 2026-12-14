import { explainEvaluation, LlmBudgetExceededError, LlmGatewayError, LlmUnavailableError } from "@adintel/llm-gateway";
import { Inject, Injectable, Logger } from "@nestjs/common";

import { EVIDENCE_PACK_SOURCE, EvidencePackUnavailableError } from "./evidence-pack.source";
import { RECOMMENDATION_LLM } from "./recommendation-llm";
import { recommendationErrors } from "./recommendations.errors";
import { RECOMMENDATION_REPOSITORY } from "./recommendations.repository";
import {
  decideRecommendationSchema,
  recommendationIdSchema,
  requestRecommendationSchema,
} from "./recommendations.schemas";
import { parseBody } from "../../iam/auth/auth.schemas";
import { PermissionDeniedError } from "../../iam/rbac/rbac.errors";

import type { EvidencePackSource } from "./evidence-pack.source";
import type { RecommendationLlm } from "./recommendation-llm";
import type { RecommendationRepository } from "./recommendations.repository";
import type { RecommendationStatus, StoredRecommendation, Verdict, VerifierOutcome } from "./recommendations.types";
import type { AccessContext } from "../../iam/rbac/access-context";
import type { commonV1 } from "@adintel/contracts";
import type { PermissionKey } from "@adintel/shared";

interface EvidencedTextBody {
  text_vi: string;
  evidence_ids: string[];
}

// The shape of the contract's Recommendation, as plain data.
export interface RecommendationBody {
  id: string;
  evaluation_id: string;
  verdict: Verdict;
  verifier_result: VerifierOutcome;
  claims: EvidencedTextBody[];
  counter_evidence: EvidencedTextBody[];
  actions: { action: string; evidence_ids: string[] }[];
  status: RecommendationStatus;
  decided_by: string | null;
  created_at: string;
}

export interface RecommendationOutcome {
  readonly body: RecommendationBody;
  // The permission that allowed the request, for the audit row.
  readonly permission: PermissionKey;
}

const REQUEST_PERMISSION: Record<commonV1.Level, PermissionKey> = {
  campaign: "campaigns.request_recommendation",
  creative: "creatives.request_recommendation",
};

function toBody(stored: StoredRecommendation): RecommendationBody {
  return {
    id: stored.id,
    evaluation_id: stored.evaluationId,
    verdict: stored.verdict,
    verifier_result: stored.verifierResult,
    claims: stored.claims.map((claim) => ({ text_vi: claim.text_vi, evidence_ids: [...claim.evidence_ids] })),
    counter_evidence: stored.counterEvidence.map((item) => ({
      text_vi: item.text_vi,
      evidence_ids: [...item.evidence_ids],
    })),
    // The contract has no text_vi on an action; the full action stays in recommendations.actions.
    actions: stored.actions.map((action) => ({ action: action.action, evidence_ids: [...action.evidence_ids] })),
    status: stored.status,
    decided_by: stored.decidedBy,
    created_at: stored.createdAt.toISOString(),
  };
}

function assertMayAct(access: AccessContext, level: commonV1.Level): PermissionKey {
  const permission = REQUEST_PERMISSION[level];
  if (!access.can(permission)) throw new PermissionDeniedError([permission]);
  return permission;
}

@Injectable()
export class RecommendationsService {
  private readonly logger = new Logger(RecommendationsService.name);

  constructor(
    @Inject(RECOMMENDATION_REPOSITORY) private readonly repository: RecommendationRepository,
    @Inject(EVIDENCE_PACK_SOURCE) private readonly packs: EvidencePackSource,
    @Inject(RECOMMENDATION_LLM) private readonly llm: RecommendationLlm,
  ) {}

  async request(access: AccessContext, rawBody: unknown): Promise<RecommendationOutcome> {
    const body = parseBody(requestRecommendationSchema, rawBody);
    const evaluation = await this.repository.findEvaluation(body.evaluation_id, access.appScope);
    if (evaluation === null) throw recommendationErrors.evaluationNotFound();
    const permission = assertMayAct(access, evaluation.level);

    const pack = await this.packs.packFor(evaluation).catch((error: unknown) => {
      if (!(error instanceof EvidencePackUnavailableError)) throw error;
      this.logger.error(`evidence pack unavailable for evaluation ${evaluation.id}: ${error.message}`);
      throw recommendationErrors.evidencePackUnavailable();
    });
    if (pack.evaluation_id !== evaluation.id) {
      this.logger.error(`evidence pack of ${pack.evaluation_id} returned for evaluation ${evaluation.id}`);
      throw recommendationErrors.evidencePackUnavailable();
    }

    const result = await explainEvaluation({
      gateway: this.llm.gateway,
      runLog: this.llm.runLog,
      pack,
      label: evaluation.label,
    }).catch((error: unknown) => {
      throw this.mapGatewayError(error);
    });

    const stored = await this.repository.insert(
      result.status === "passed"
        ? {
            evaluationId: evaluation.id,
            aiRunId: result.usage.runId,
            verdict: result.output.verdict,
            claims: result.output.claims,
            counterEvidence: result.output.counter_evidence,
            actions: result.output.actions,
          }
        : {
            // The rejected answer is dropped (ADR 0005); only the fact that there is not enough ground is kept.
            evaluationId: evaluation.id,
            aiRunId: result.usage.runId,
            verdict: "insufficient_evidence",
            claims: [],
            counterEvidence: [],
            actions: [],
          },
    );
    return { body: toBody(stored), permission };
  }

  async decide(access: AccessContext, rawId: string, rawBody: unknown): Promise<RecommendationOutcome> {
    const { id } = parseBody(recommendationIdSchema, { id: rawId });
    const body = parseBody(decideRecommendationSchema, rawBody);
    const found = await this.repository.findById(id, access.appScope);
    if (found === null) throw recommendationErrors.notFound();
    const permission = assertMayAct(access, found.level);
    // A Recommendation the verifier refused says "not enough ground"; there is nothing to accept or to reject.
    if (found.verifierResult !== "passed") throw recommendationErrors.notVerified();
    if (found.status !== "shown") throw recommendationErrors.alreadyDecided();
    const decided = await this.repository.decide(id, body.status, access.userId);
    if (decided === null) throw recommendationErrors.alreadyDecided();
    return { body: toBody(decided), permission };
  }

  private mapGatewayError(error: unknown): unknown {
    if (error instanceof LlmBudgetExceededError) return recommendationErrors.budgetExceeded(error.purpose);
    if (error instanceof LlmGatewayError) {
      const detail = error instanceof LlmUnavailableError ? `failures=${String(error.failures.length)}` : error.message;
      this.logger.error(`llm gateway ${error.code}: ${detail}`);
      return recommendationErrors.aiUnavailable();
    }
    return error;
  }
}
