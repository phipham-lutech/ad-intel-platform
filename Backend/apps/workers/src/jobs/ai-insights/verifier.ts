import { llmInsightOutputV1 } from "@adintel/contracts";
import {
  decimalFromCount,
  decimalFromString,
  extractStatedNumbers,
  matchesWithinRounding,
  times100,
} from "@adintel/llm-gateway";

import type { Candidate } from "./candidates";
import type { Decimal, StatedNumber, VerifierIssue, VerifyOutcome } from "@adintel/llm-gateway";

export type LlmInsightOutput = llmInsightOutputV1.LlmInsightOutput;

const STATEMENT_DIRECTION = {
  attribute_value_outperforms: "outperforms",
  attribute_value_underperforms: "underperforms",
} as const;

// Figures any statement may quote without citing them: the neutral Lift 1 that the interval is compared with.
const BASELINE_FIGURES: readonly Decimal[] = [decimalFromCount(1)];

function pathOf(segments: readonly (string | number)[]): string {
  return segments.reduce<string>(
    (path, segment) =>
      typeof segment === "number" ? `${path}[${String(segment)}]` : path === "" ? segment : `${path}.${segment}`,
    "",
  );
}

function figuresOf(candidate: Candidate): Decimal[] {
  const { row } = candidate;
  const figures: Decimal[] = [decimalFromCount(row.withN), decimalFromCount(row.withoutN)];
  for (const text of [row.lift, row.ciLow, row.ciHigh, row.winRateWith, row.winRateWithout]) {
    const figure = text === null ? null : decimalFromString(text);
    if (figure !== null) figures.push(figure);
  }
  // An attribute value may carry a number itself ("1.5" for hook_seconds, "9_16" for aspect_ratio).
  for (const part of row.value.match(/\d+(?:\.\d+)?/g) ?? []) {
    const figure = decimalFromString(part);
    if (figure !== null) figures.push(figure);
  }
  return figures;
}

function matchesAny(stated: StatedNumber, allowed: readonly Decimal[]): boolean {
  return stated.readings.some((reading) =>
    allowed.some(
      (figure) =>
        matchesWithinRounding(reading, figure) || (stated.percent && matchesWithinRounding(reading, times100(figure))),
    ),
  );
}

function dayMonthOf(date: string): string {
  const [, month = 0, day = 0] = date.split("-").map(Number);
  return `${String(day)}/${String(month)}`;
}

function checkText(
  text: string,
  textPath: string,
  cited: readonly Candidate[],
  known: ReadonlyMap<string, Candidate>,
  citedIds: readonly string[],
  issues: VerifierIssue[],
): void {
  const dates = new Set(cited.map(({ row }) => row.computedOn));
  const cohortDays = new Set(cited.map(({ row }) => Number(row.cohortAge.slice(1))));
  const extracted = extractStatedNumbers(text, new Set([...dates].map(dayMonthOf)));
  for (const mention of extracted.evidenceMentions) {
    if (!known.has(mention)) {
      issues.push({
        code: "UNKNOWN_EVIDENCE_MENTION",
        path: textPath,
        message: `The text names ${mention}, which is not an evidence id of the prompt.`,
      });
    } else if (!citedIds.includes(mention)) {
      issues.push({
        code: "UNCITED_EVIDENCE_MENTION",
        path: textPath,
        message: `The text names ${mention}, which is not in the evidence_ids of this Insight.`,
      });
    }
  }
  for (const day of extracted.cohortDays) {
    if (cohortDays.has(day)) continue;
    issues.push({
      code: "NUMBER_NOT_IN_EVIDENCE",
      path: textPath,
      message: `Cohort age D${String(day)} is not the cohort age of the evidence this text cites.`,
    });
  }
  for (const date of extracted.dates) {
    if (dates.has(date.iso)) continue;
    issues.push({
      code: "NUMBER_NOT_IN_EVIDENCE",
      path: textPath,
      message: `The date ${date.raw} is not the day of the evidence this text cites.`,
    });
  }
  const allowed = [...cited.flatMap(figuresOf), ...BASELINE_FIGURES, ...[...cohortDays].map(decimalFromCount)];
  const citedList = citedIds.join(", ");
  for (const stated of extracted.numbers) {
    if (matchesAny(stated, allowed)) continue;
    issues.push({
      code: "NUMBER_NOT_IN_EVIDENCE",
      path: textPath,
      message: `The number "${stated.raw}" does not match any figure of the evidence this text cites (${citedList}).`,
    });
  }
}

// Fixed rules, no model involved: the JSON has the contract shape, every cited id exists, what the Insight says about
// attribute, value and direction is what the cited Lift rows say, and every number in the text comes from those rows.
export function verifyInsightDrafts(raw: unknown, candidates: readonly Candidate[]): VerifyOutcome<LlmInsightOutput> {
  const parsed = llmInsightOutputV1.LlmInsightOutput.safeParse(raw);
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
  const known = new Map(candidates.map((candidate) => [candidate.evidenceId, candidate]));
  const issues: VerifierIssue[] = [];
  parsed.data.insights.forEach((draft, index) => {
    const base = `insights[${String(index)}]`;
    const cited: Candidate[] = [];
    draft.evidence_ids.forEach((id, position) => {
      const candidate = known.get(id);
      if (candidate === undefined) {
        issues.push({
          code: "UNKNOWN_EVIDENCE_ID",
          path: `${base}.evidence_ids[${String(position)}]`,
          message: `${id} is not an evidence id of the prompt.`,
        });
      } else {
        cited.push(candidate);
      }
    });
    for (const candidate of cited) {
      const { row, direction, evidenceId } = candidate;
      if (row.attribute !== draft.attribute || row.value !== draft.value) {
        issues.push({
          code: "EVIDENCE_MISMATCH",
          path: `${base}.evidence_ids`,
          message: `${evidenceId} is about ${row.attribute}=${row.value}, not ${draft.attribute}=${draft.value}.`,
        });
      }
      if (STATEMENT_DIRECTION[draft.statement_code] !== direction) {
        issues.push({
          code: "DIRECTION_MISMATCH",
          path: `${base}.statement_code`,
          message: `${evidenceId} has direction ${direction}, which ${draft.statement_code} does not state.`,
        });
      }
    }
    checkText(draft.text_vi, `${base}.text_vi`, cited, known, draft.evidence_ids, issues);
  });
  return issues.length === 0 ? { ok: true, output: parsed.data } : { ok: false, issues };
}
