import { llmRecommendationOutputV1 } from "@adintel/contracts";

import { indexPack } from "./evidence-index";
import { extractStatedNumbers, matchesWithinRounding, times100 } from "./numbers";

import type { EvidenceIndex } from "./evidence-index";
import type { StatedNumber } from "./numbers";
import type { commonV1, evidencePackV1 } from "@adintel/contracts";

export type LlmRecommendationOutput = llmRecommendationOutputV1.LlmRecommendationOutput;

export const VERIFIER_ISSUE_CODES = [
  "SCHEMA_INVALID",
  "CLAIMS_REQUIRED",
  "COUNTER_EVIDENCE_REQUIRED",
  "UNKNOWN_EVIDENCE_ID",
  "UNKNOWN_EVIDENCE_MENTION",
  "UNCITED_EVIDENCE_MENTION",
  "NUMBER_NOT_IN_EVIDENCE",
  "SCALE_FORBIDDEN",
  "EVIDENCE_MISMATCH",
  "DIRECTION_MISMATCH",
] as const;
export type VerifierIssueCode = (typeof VERIFIER_ISSUE_CODES)[number];

export interface VerifierIssue {
  readonly code: VerifierIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface VerifyRecommendationInput {
  readonly raw: unknown;
  readonly pack: evidencePackV1.EvidencePack;
  // Read only here. It never goes into a prompt, and no issue message may name it.
  readonly label: commonV1.Label;
}

export type VerifyRecommendationResult =
  | { readonly ok: true; readonly output: LlmRecommendationOutput }
  | { readonly ok: false; readonly issues: VerifierIssue[] };

const SCALE_BLOCKING_LABELS: ReadonlySet<commonV1.Label> = new Set(["learning", "underperform"]);

interface Statement {
  readonly path: string;
  readonly text: string;
  readonly evidenceIds: readonly string[];
}

function pathOf(segments: readonly (string | number)[]): string {
  return segments.reduce<string>(
    (path, segment) =>
      typeof segment === "number" ? `${path}[${String(segment)}]` : path === "" ? segment : `${path}.${segment}`,
    "",
  );
}

function statementsOf(output: LlmRecommendationOutput): Statement[] {
  const statements: Statement[] = [];
  for (const section of ["claims", "counter_evidence", "actions"] as const) {
    output[section].forEach((item, index) => {
      statements.push({ path: `${section}[${String(index)}]`, text: item.text_vi, evidenceIds: item.evidence_ids });
    });
  }
  return statements;
}

function matchesAny(stated: StatedNumber, allowed: EvidenceIndex["commonFigures"]): boolean {
  return stated.readings.some((reading) =>
    allowed.some(
      (figure) =>
        matchesWithinRounding(reading, figure) || (stated.percent && matchesWithinRounding(reading, times100(figure))),
    ),
  );
}

function checkStatement(statement: Statement, index: EvidenceIndex, issues: VerifierIssue[]): void {
  const textPath = `${statement.path}.text_vi`;
  const extracted = extractStatedNumbers(statement.text, index.dayMonths);
  for (const mention of extracted.evidenceMentions) {
    if (!index.knownIds.has(mention)) {
      issues.push({
        code: "UNKNOWN_EVIDENCE_MENTION",
        path: textPath,
        message: `The text names ${mention}, which is not an evidence id of the pack.`,
      });
    } else if (!statement.evidenceIds.includes(mention)) {
      issues.push({
        code: "UNCITED_EVIDENCE_MENTION",
        path: textPath,
        message: `The text names ${mention}, which is not in the evidence_ids of this item.`,
      });
    }
  }
  for (const day of extracted.cohortDays) {
    if (index.cohortDays.has(day)) continue;
    issues.push({
      code: "NUMBER_NOT_IN_EVIDENCE",
      path: textPath,
      message: `Cohort age D${String(day)} does not appear in the evidence pack.`,
    });
  }
  for (const date of extracted.dates) {
    if (index.dates.has(date.iso)) continue;
    issues.push({
      code: "NUMBER_NOT_IN_EVIDENCE",
      path: textPath,
      message: `The date ${date.raw} does not appear in the dates of the evidence pack.`,
    });
  }
  const cited = statement.evidenceIds.filter((id) => index.knownIds.has(id));
  const allowed = [...cited.flatMap((id) => index.figuresOf(id)), ...index.commonFigures];
  const citedList = cited.join(", ") || "none";
  for (const stated of extracted.numbers) {
    if (matchesAny(stated, allowed)) continue;
    issues.push({
      code: "NUMBER_NOT_IN_EVIDENCE",
      path: textPath,
      message: `The number "${stated.raw}" does not match any figure of the evidence this text cites (${citedList}).`,
    });
  }
}

function checkEvidenceIds(output: LlmRecommendationOutput, index: EvidenceIndex, issues: VerifierIssue[]): void {
  for (const section of ["claims", "counter_evidence", "actions"] as const) {
    output[section].forEach((item, itemIndex) => {
      item.evidence_ids.forEach((id, idIndex) => {
        if (index.knownIds.has(id)) return;
        issues.push({
          code: "UNKNOWN_EVIDENCE_ID",
          path: `${section}[${String(itemIndex)}].evidence_ids[${String(idIndex)}]`,
          message: `${id} is not an evidence id of the pack.`,
        });
      });
    });
  }
}

function checkScale(
  output: LlmRecommendationOutput,
  label: commonV1.Label,
  index: EvidenceIndex,
  issues: VerifierIssue[],
): void {
  const raises = output.actions
    .map((action, position) => ({ action, position }))
    .filter(({ action }) => action.action === "increase_budget");
  if (output.verdict !== "scale" && raises.length === 0) return;
  const reason =
    index.failedGates.length > 0
      ? `gate ${index.failedGates.map((gate) => `${gate.gate} (${gate.evidenceId})`).join(", ")} did not pass`
      : SCALE_BLOCKING_LABELS.has(label)
        ? "a verification rule blocks it for this subject"
        : null;
  if (reason === null) return;
  if (output.verdict === "scale") {
    issues.push({
      code: "SCALE_FORBIDDEN",
      path: "verdict",
      message: `Verdict "scale" is not allowed: ${reason}. Choose another verdict.`,
    });
  }
  for (const { position } of raises) {
    issues.push({
      code: "SCALE_FORBIDDEN",
      path: `actions[${String(position)}].action`,
      message: `Action "increase_budget" is not allowed: ${reason}.`,
    });
  }
}

export function verifyRecommendation(input: VerifyRecommendationInput): VerifyRecommendationResult {
  const parsed = llmRecommendationOutputV1.LlmRecommendationOutput.safeParse(input.raw);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        code: "SCHEMA_INVALID",
        path: pathOf(issue.path as (string | number)[]),
        message: issue.message,
      })),
    };
  }
  const output = parsed.data;
  const index = indexPack(input.pack);
  const issues: VerifierIssue[] = [];

  checkEvidenceIds(output, index, issues);
  for (const statement of statementsOf(output)) checkStatement(statement, index, issues);
  if (output.verdict !== "insufficient_evidence") {
    if (output.claims.length === 0) {
      issues.push({ code: "CLAIMS_REQUIRED", path: "claims", message: "At least one claim is required." });
    }
    if (output.counter_evidence.length === 0) {
      issues.push({
        code: "COUNTER_EVIDENCE_REQUIRED",
        path: "counter_evidence",
        message: "At least one counter evidence item is required unless the verdict is insufficient_evidence.",
      });
    }
  }
  checkScale(output, input.label, index, issues);
  return issues.length === 0 ? { ok: true, output } : { ok: false, issues };
}
