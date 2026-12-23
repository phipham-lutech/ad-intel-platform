import { SqlLlmStore } from "@adintel/llm-gateway";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";

import { runAiInsights, type AiInsightsDeps, type AiInsightsLogger, type AiInsightsResult } from "./ai-insights-job";
import { loadAiInsightsEnv } from "./config";
import { createInsightLlm, llmKeyStore, llmSettingsSource } from "./llm";
import { PgInsightStore } from "./pg-insight-store";

import type { Job } from "bullmq";
import type { Pool } from "pg";

export { AI_INSIGHTS_JOB, runAiInsights } from "./ai-insights-job";
export type { AiInsightsDeps, AiInsightsInput, AiInsightsLogger, AiInsightsResult } from "./ai-insights-job";
export { selectCandidateGroups } from "./candidates";
export type { Candidate, CandidateGroup } from "./candidates";
export { EVALUATION_LISTENER_GROUP, startEvaluationListener } from "./evaluation-listener";
export type { EvaluationListener } from "./evaluation-listener";
export { aiInsightsEnvSchema, loadAiInsightsEnv } from "./config";
export { createInsightLlm, envLlmCredentials, gatewayConfigFor, llmKeyStore, llmSettingsSource } from "./llm";
export type { InsightLlm } from "./llm";
export { compareToOne, coverageKey, directionOf, liftRowId } from "./lift-math";
export { PgInsightStore } from "./pg-insight-store";
export { buildInsightDraftPrompt, INSIGHT_DRAFT_PROMPT_VERSION } from "./prompt";
export type * from "./types";
export { verifyInsightDrafts } from "./verifier";

export const AI_INSIGHTS_QUEUE = "ai-insights";

const jobDataSchema = z.object({ computed_on: z.iso.date().optional() }).loose();

export function liveAiInsightsDeps(
  pool: Pool,
  logger: AiInsightsLogger,
  source?: Record<string, string | undefined>,
): AiInsightsDeps {
  const env = loadAiInsightsEnv(source);
  const sourceEnv = source ?? process.env;
  const llm = createInsightLlm(
    new SqlLlmStore(pool),
    env,
    logger,
    llmSettingsSource(pool, sourceEnv),
    llmKeyStore(pool, sourceEnv),
  );
  return {
    store: new PgInsightStore(pool),
    gateway: llm.gateway,
    runLog: llm.runLog,
    configured: () => llm.configured(),
    maxCandidatesPerCall: env.AI_INSIGHTS_MAX_CANDIDATES_PER_CALL,
    maxCallsPerRun: env.AI_INSIGHTS_MAX_CALLS_PER_RUN,
    logger,
  };
}

// Handler for the jobs of the ai-insights queue. The evaluation listener adds one when the daily Evaluation
// finishes, naming the day of lift_results to read as `computed_on`; without it the latest computed day is used.
export function createAiInsightsHandler(deps: AiInsightsDeps): (job: Pick<Job, "data">) => Promise<AiInsightsResult> {
  return async (job) => {
    const data = jobDataSchema.safeParse(job.data ?? {});
    // A payload that is not a date will not become one on a retry.
    if (!data.success) throw new UnrecoverableError(`ai-insights: invalid job data: ${data.error.message}`);
    const { computed_on: computedOn } = data.data;
    return runAiInsights(deps, computedOn === undefined ? {} : { computedOn });
  };
}
