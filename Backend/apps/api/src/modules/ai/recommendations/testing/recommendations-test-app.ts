import { readFileSync } from "node:fs";
import path from "node:path";

import { evidencePackV1 } from "@adintel/contracts";
import { DefaultLlmGateway, InMemoryLlmLedger } from "@adintel/llm-gateway";

import { MemoryRecommendationRepository } from "./memory-recommendation-repository";
import { AUDIT_REPOSITORY } from "../../../iam/audit/audit.types";
import { MemoryAuditRepository } from "../../../iam/audit/testing/memory-audit-repository";
import { createRbacTestApp } from "../../../iam/rbac/testing/rbac-test-app";
import { EVIDENCE_PACK_SOURCE } from "../evidence-pack.source";
import { RECOMMENDATION_LLM } from "../recommendation-llm";
import { RECOMMENDATION_REPOSITORY } from "../recommendations.repository";

import type { RbacTestApp } from "../../../iam/rbac/testing/rbac-test-app";
import type { EvidencePackSource } from "../evidence-pack.source";
import type { EvaluationForRecommendation } from "../recommendations.types";
import type {
  LlmGatewayConfig,
  LlmProvider,
  LlmProviderAdapter,
  ProviderCallParams,
  ProviderCallResult,
} from "@adintel/llm-gateway";

export const CAMPAIGN_EVALUATION_ID = "0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d";
export const CREATIVE_EVALUATION_ID = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
export const APP_BJ = "3eb19f4b-6a5d-4c8e-8faa-4b5c6d7e8f90";
export const APP_SM = "7c6d5e4f-3a2b-4c1d-9e8f-0a1b2c3d4e5f";

const EXAMPLES = path.resolve(__dirname, "../../../../../../../contracts/schemas/examples");

function example(file: string): { valid: Record<string, unknown> } {
  return JSON.parse(readFileSync(path.join(EXAMPLES, file), "utf8")) as { valid: Record<string, unknown> };
}

// The committed contract example pack: G3 and G4 failed, so a Gate other than G5 did not pass.
export function examplePack(evaluationId = CAMPAIGN_EVALUATION_ID): evidencePackV1.EvidencePack {
  const pack = evidencePackV1.EvidencePack.parse(
    example("evidence-pack.v1/EvidencePack.examples.json").valid.campaign_pack,
  );
  return { ...pack, evaluation_id: evaluationId };
}

export function exampleOutput(): unknown {
  return example("llm-recommendation-output.v1/LlmRecommendationOutput.examples.json").valid.hold;
}

export const TEST_LLM_CONFIG: LlmGatewayConfig = {
  purposes: {
    EVALUATION_EXPLAIN: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0.1,
      maxTokens: 2048,
      promptVersion: "eval-explain-v1",
    },
    INSIGHT_DRAFT: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0.1,
      maxTokens: 1024,
      promptVersion: "insight-v1",
    },
    CREATIVE_ATTRIBUTES: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0.1,
      maxTokens: 512,
      promptVersion: "attrs-v1",
    },
  },
  pricing: { "gemini:gemini-2.5-flash": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" } },
};

// Stands in for Gemini: replies in order, or throws when a reply is an Error.
export class ScriptedAdapter implements LlmProviderAdapter {
  readonly provider: LlmProvider = "gemini";
  readonly calls: ProviderCallParams[] = [];

  constructor(private readonly replies: unknown[]) {}

  call(params: ProviderCallParams): Promise<ProviderCallResult> {
    this.calls.push(params);
    const reply = this.replies.shift();
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve({ text: JSON.stringify(reply), inputTokens: 1500, outputTokens: 400 });
  }
}

export interface RecommendationsTestApp extends RbacTestApp {
  adapter: ScriptedAdapter;
  ledger: InMemoryLlmLedger;
  store: MemoryRecommendationRepository;
  audit: MemoryAuditRepository;
  // What the pack source returns for an evaluation id; an unknown id makes the source fail.
  packs: Map<string, evidencePackV1.EvidencePack>;
  addEvaluation(evaluation: Partial<EvaluationForRecommendation> & Pick<EvaluationForRecommendation, "id">): void;
}

export interface RecommendationsTestAppOptions {
  replies?: unknown[];
  dailyBudgetUsd?: string | null;
  packSource?: EvidencePackSource;
}

export async function createRecommendationsTestApp(
  options: RecommendationsTestAppOptions = {},
): Promise<RecommendationsTestApp> {
  const adapter = new ScriptedAdapter(options.replies ?? []);
  const ledger = new InMemoryLlmLedger();
  const budget = options.dailyBudgetUsd === undefined ? "5" : options.dailyBudgetUsd;
  if (budget !== null) ledger.setDailyLimit("EVALUATION_EXPLAIN", budget);
  const gateway = new DefaultLlmGateway({
    config: TEST_LLM_CONFIG,
    adapters: [adapter],
    runs: ledger,
    budgets: ledger,
  });
  const repository = new MemoryRecommendationRepository((aiRunId) => {
    const run = ledger.runs.find((candidate) => candidate.id === aiRunId);
    return run?.verifierResult === "passed" ? "passed" : "rejected";
  });
  const audit = new MemoryAuditRepository(
    () => new Date(),
    () => null,
  );
  const packs = new Map<string, evidencePackV1.EvidencePack>();
  const packSource: EvidencePackSource = options.packSource ?? {
    packFor: (evaluation) => {
      const pack = packs.get(evaluation.id);
      return pack === undefined ? Promise.reject(new Error("no pack for the evaluation")) : Promise.resolve(pack);
    },
  };
  const base = await createRbacTestApp({
    fullApp: true,
    configure: (builder) =>
      builder
        .overrideProvider(RECOMMENDATION_REPOSITORY)
        .useValue(repository)
        .overrideProvider(RECOMMENDATION_LLM)
        .useValue({ gateway, runLog: gateway })
        .overrideProvider(EVIDENCE_PACK_SOURCE)
        .useValue(packSource)
        .overrideProvider(AUDIT_REPOSITORY)
        .useValue(audit),
  });
  return {
    ...base,
    adapter,
    ledger,
    store: repository,
    audit,
    packs,
    addEvaluation: (evaluation) => {
      const full: EvaluationForRecommendation = {
        level: "campaign",
        appId: APP_BJ,
        label: "candidate",
        ...evaluation,
      };
      repository.addEvaluation(full);
      packs.set(full.id, examplePack(full.id));
    },
  };
}
