import { createHash } from "node:crypto";

import { buildRetryNotice, generateVerified, LlmBudgetExceededError } from "@adintel/llm-gateway";

import { selectCandidateGroups } from "./candidates";
import { coverageKeyOfRow, directionOf, liftKeyText, strengthOf } from "./lift-math";
import { buildInsightDraftPrompt, INSIGHT_OUTPUT_SCHEMA } from "./prompt";
import { verifyInsightDrafts } from "./verifier";

import type { Candidate, CandidateGroup } from "./candidates";
import type { ActiveInsight, EvidenceLiftRow, InsightStore, LiftRow, NewInsight } from "./types";
import type { LlmInsightOutput } from "./verifier";
import type { LlmGateway, VerifierRunLog } from "@adintel/llm-gateway";

export const AI_INSIGHTS_JOB = "ai-insights";

export const DEFAULT_MAX_CANDIDATES_PER_CALL = 10;
export const DEFAULT_MAX_CALLS_PER_RUN = 20;

export interface AiInsightsLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface AiInsightsDeps {
  store: InsightStore;
  gateway: LlmGateway;
  runLog: VerifierRunLog;
  // Whether any LLM key exists; without this check the model is always called.
  configured?: () => Promise<boolean>;
  maxCandidatesPerCall?: number;
  maxCallsPerRun?: number;
  logger?: AiInsightsLogger;
}

export interface AiInsightsInput {
  // The day of lift_results to read; the latest computed day when absent.
  computedOn?: string;
}

export interface AiInsightsResult {
  computedOn: string | null;
  retired: number;
  // Lift rows put to the model: interval excludes 1 and no Insight covers them yet.
  candidates: number;
  calls: number;
  proposed: number;
  // Calls whose answer the verifier refused twice: nothing was stored for them.
  rejected: number;
  budgetExhausted: boolean;
  // There were candidates but no LLM key to draft them with.
  unconfigured: boolean;
}

const silent: AiInsightsLogger = { info: () => undefined, warn: () => undefined };

const STATEMENT_DIRECTION = {
  attribute_value_outperforms: "outperforms",
  attribute_value_underperforms: "underperforms",
} as const;

function retireReason(insight: ActiveInsight, rows: ReadonlyMap<string, LiftRow>): string | null {
  for (const key of insight.evidenceKeys) {
    const latest = rows.get(liftKeyText(key));
    // No row that day means a side of the sample shrank below the minimum and the Lift was not recomputed; the
    // Insight stays until a row says otherwise.
    if (latest === undefined) continue;
    const direction = directionOf(latest);
    if (direction === insight.direction) continue;
    return direction === null
      ? `the confidence interval of ${key.attribute}=${key.value} (${key.cohortAge}) contains 1 on ${latest.computedOn}`
      : `the Lift of ${key.attribute}=${key.value} (${key.cohortAge}) turned ${direction} on ${latest.computedOn}`;
  }
  return null;
}

// An Insight whose Lift no longer holds is retired by the system: the interval of any cited row on the day now
// contains 1, or the Lift is undefined, or it moved to the other side.
async function retireStale(store: InsightStore, computedOn: string, logger: AiInsightsLogger): Promise<number> {
  const active = await store.activeInsights();
  if (active.length === 0) return 0;
  const keys = active.flatMap((insight) => insight.evidenceKeys);
  const rows = new Map((await store.liftRows(computedOn, keys)).map((row) => [liftKeyText(row), row]));
  let retired = 0;
  for (const insight of active) {
    const reason = retireReason(insight, rows);
    if (reason === null) continue;
    if (await store.autoRetire(insight.id, reason)) {
      retired += 1;
      logger.info(`ai-insights: insight ${insight.id} retired: ${reason}`);
    }
  }
  return retired;
}

function evidenceRowOf(candidate: Candidate): EvidenceLiftRow {
  const { row, liftId } = candidate;
  return {
    id: liftId,
    computed_on: row.computedOn,
    basis: row.basis,
    app_id: row.appId,
    os: row.os,
    platform_code: row.platformCode,
    cohort_age: row.cohortAge,
    attribute: row.attribute,
    value: row.value,
    with_n: row.withN,
    without_n: row.withoutN,
    win_rate_with: row.winRateWith,
    win_rate_without: row.winRateWithout,
    lift: row.lift,
    ci_low: row.ciLow,
    ci_high: row.ciHigh,
  };
}

function toInsight(
  group: CandidateGroup,
  draft: LlmInsightOutput["insights"][number],
  cited: readonly Candidate[],
  runId: string,
): NewInsight | null {
  const direction = STATEMENT_DIRECTION[draft.statement_code];
  const strongest = [...cited].sort((a, b) => strengthOf(b.row, b.direction) - strengthOf(a.row, a.direction))[0];
  if (strongest === undefined) return null;
  const { row } = strongest;
  const evidence = cited.map(evidenceRowOf);
  return {
    scope: { app_id: group.appId, os: group.os, platform: group.platformCode },
    statementCode: draft.statement_code.toUpperCase(),
    params: {
      attribute: draft.attribute,
      value: draft.value,
      basis: group.basis,
      direction,
      cohort_age: row.cohortAge,
      cohort_ages: [...new Set(cited.map((candidate) => candidate.row.cohortAge))].sort(),
      lift: row.lift,
      ci_low: row.ciLow,
      ci_high: row.ciHigh,
      with_n: row.withN,
      without_n: row.withoutN,
    },
    evidence: { lift_ids: evidence.map((item) => item.id), lift: evidence },
    aiTextVi: draft.text_vi,
    createdByRun: runId,
  };
}

async function draftGroup(
  deps: AiInsightsDeps,
  group: CandidateGroup,
  seen: Set<string>,
  logger: AiInsightsLogger,
): Promise<{ proposed: number; rejected: boolean }> {
  const input = buildInsightDraftPrompt(group);
  const generated = await generateVerified<LlmInsightOutput>({
    gateway: deps.gateway,
    runLog: deps.runLog,
    request: {
      purpose: "INSIGHT_DRAFT",
      input,
      schema: INSIGHT_OUTPUT_SCHEMA,
      evidencePackHash: createHash("sha256").update(input.user).digest("hex"),
    },
    verify: (raw) => verifyInsightDrafts(raw, group.candidates),
    retryNotice: buildRetryNotice,
  });
  if (generated.status === "rejected") {
    // The refused answer is dropped, like a refused Recommendation (ADR 0005); only the ai_runs rows remain.
    logger.warn(`ai-insights: answer for ${group.platformCode}/${group.os} refused by the verifier twice, dropped`);
    return { proposed: 0, rejected: true };
  }
  let proposed = 0;
  const byId = new Map(group.candidates.map((candidate) => [candidate.evidenceId, candidate]));
  for (const draft of generated.output.insights) {
    const cited = [...new Set(draft.evidence_ids)].flatMap((id) => byId.get(id) ?? []);
    const insight = toInsight(group, draft, cited, generated.usage.runId);
    const first = cited[0];
    if (insight === null || first === undefined) continue;
    const key = coverageKeyOfRow(first.row, first.direction);
    if (seen.has(key)) continue;
    seen.add(key);
    if (await deps.store.insertProposed(insight)) proposed += 1;
  }
  return { proposed, rejected: false };
}

// ai-insights (spec 8.2): after the daily Evaluation, read the day's Lift, retire Insights the new Lift contradicts,
// and turn the notable Lifts that no Insight covers into proposed Insights. A Lift whose confidence interval contains 1
// is never offered to the model, so it can never become an Insight.
export async function runAiInsights(deps: AiInsightsDeps, input: AiInsightsInput = {}): Promise<AiInsightsResult> {
  const logger = deps.logger ?? silent;
  const result: AiInsightsResult = {
    computedOn: null,
    retired: 0,
    candidates: 0,
    calls: 0,
    proposed: 0,
    rejected: 0,
    budgetExhausted: false,
    unconfigured: false,
  };
  const computedOn = input.computedOn ?? (await deps.store.latestComputedOn());
  if (computedOn === null) return result;
  result.computedOn = computedOn;

  result.retired = await retireStale(deps.store, computedOn, logger);

  const covered = await deps.store.coveredKeys();
  const rows = await deps.store.notableLift(computedOn);
  const groups = selectCandidateGroups(rows, covered, {
    maxPerGroup: deps.maxCandidatesPerCall ?? DEFAULT_MAX_CANDIDATES_PER_CALL,
    maxGroups: deps.maxCallsPerRun ?? DEFAULT_MAX_CALLS_PER_RUN,
  });
  result.candidates = groups.reduce((sum, group) => sum + group.candidates.length, 0);

  // No key is a setup that is not finished, not a failure: the candidates stay uncovered for the first run with a key.
  if (groups.length > 0 && deps.configured !== undefined && !(await deps.configured())) {
    result.unconfigured = true;
    logger.warn("ai-insights: no LLM key in Settings or the env, no Insight is drafted");
    return result;
  }

  const seen = new Set<string>();
  for (const group of groups) {
    try {
      const outcome = await draftGroup(deps, group, seen, logger);
      result.calls += 1;
      result.proposed += outcome.proposed;
      if (outcome.rejected) result.rejected += 1;
    } catch (error) {
      // Out of budget is an expected end of the day, not a failure (FR-AI-04). Anything else is thrown so the queue
      // retries; what was stored for earlier groups is covered, so the retry only drafts the rest.
      if (!(error instanceof LlmBudgetExceededError)) throw error;
      result.budgetExhausted = true;
      logger.warn("ai-insights: INSIGHT_DRAFT budget is spent for today, stopping");
      break;
    }
  }
  return result;
}
