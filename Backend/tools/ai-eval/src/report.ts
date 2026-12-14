import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { CaseResult } from "./runner";
import type { commonV1 } from "@adintel/contracts";

export type ProviderMode = "fake" | "live";

export interface LabelBreakdown {
  readonly cases: number;
  readonly passed: number;
  readonly rejected: number;
  readonly errors: number;
  readonly verdictAligned: number;
}

export interface PromptVersionReport {
  readonly promptVersion: string;
  readonly provider: ProviderMode;
  // True while every case is synthetic: the figures check the harness, not the model.
  readonly synthetic: boolean;
  readonly generatedAt: string;
  readonly cases: number;
  readonly passed: number;
  readonly rejected: number;
  readonly errors: number;
  // Shares are of all cases unless the name says otherwise; null when the denominator is 0.
  readonly verifierPassRate: number | null;
  readonly verifierRejectRate: number | null;
  readonly firstPassRate: number | null;
  readonly retryRate: number | null;
  // Of the passed answers, how many chose a verdict that fits the reference Label.
  readonly verdictAlignedRate: number | null;
  // Passed answers that raise the budget where the rules forbid it. Must stay 0.
  readonly forbiddenScaleViolations: number;
  // Of the passed answers that are not insufficient_evidence, those with at least one counter evidence item.
  readonly counterEvidenceRate: number | null;
  readonly rejectionReasons: Readonly<Record<string, number>>;
  readonly errorCodes: Readonly<Record<string, number>>;
  readonly costUsd: { readonly total: string; readonly perCase: string | null };
  readonly latencyMs: { readonly mean: number | null; readonly p95: number | null };
  readonly tokens: { readonly input: number; readonly output: number };
  readonly byLabel: Readonly<Partial<Record<commonV1.Label, LabelBreakdown>>>;
}

export interface BuildReportOptions {
  readonly provider: ProviderMode;
  readonly synthetic: boolean;
  readonly generatedAt: Date;
}

function rate(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000;
}

function microToUsd(micro: bigint): string {
  const whole = micro / 1_000_000n;
  const fraction = String(micro % 1_000_000n).padStart(6, "0");
  return `${String(whole)}.${fraction}`;
}

function percentile95(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? null;
}

function tally(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

function breakdown(results: readonly CaseResult[]): Partial<Record<commonV1.Label, LabelBreakdown>> {
  const byLabel: Partial<Record<commonV1.Label, LabelBreakdown>> = {};
  for (const label of [...new Set(results.map((result) => result.label))].sort()) {
    const rows = results.filter((result) => result.label === label);
    byLabel[label] = {
      cases: rows.length,
      passed: rows.filter((row) => row.status === "passed").length,
      rejected: rows.filter((row) => row.status === "rejected").length,
      errors: rows.filter((row) => row.status === "error").length,
      verdictAligned: rows.filter((row) => row.verdictAllowed === true).length,
    };
  }
  return byLabel;
}

function reportFor(promptVersion: string, results: readonly CaseResult[], options: BuildReportOptions) {
  const passed = results.filter((result) => result.status === "passed");
  const rejected = results.filter((result) => result.status === "rejected");
  const errors = results.filter((result) => result.status === "error");
  const answered = results.length - errors.length;
  const reasoned = passed.filter((result) => result.verdict !== "insufficient_evidence");
  const totalCost = results.reduce((sum, result) => sum + result.costMicroUsd, 0n);
  const latencies = results.filter((result) => result.runs > 0).map((result) => result.latencyMs);
  const report: PromptVersionReport = {
    promptVersion,
    provider: options.provider,
    synthetic: options.synthetic,
    generatedAt: options.generatedAt.toISOString(),
    cases: results.length,
    passed: passed.length,
    rejected: rejected.length,
    errors: errors.length,
    verifierPassRate: rate(passed.length, answered),
    verifierRejectRate: rate(rejected.length, answered),
    firstPassRate: rate(passed.filter((result) => result.runs === 1).length, answered),
    retryRate: rate(results.filter((result) => result.runs > 1).length, answered),
    verdictAlignedRate: rate(passed.filter((result) => result.verdictAllowed === true).length, passed.length),
    forbiddenScaleViolations: passed.filter((result) => result.forbiddenScale).length,
    counterEvidenceRate: rate(reasoned.filter((result) => result.counterEvidenceCount >= 1).length, reasoned.length),
    rejectionReasons: tally(rejected.flatMap((result) => result.issueCodes)),
    errorCodes: tally(errors.flatMap((result) => (result.errorCode === null ? [] : [result.errorCode]))),
    costUsd: {
      total: microToUsd(totalCost),
      perCase: answered === 0 ? null : microToUsd(totalCost / BigInt(answered)),
    },
    latencyMs: {
      mean:
        latencies.length === 0 ? null : Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length),
      p95: percentile95(latencies),
    },
    tokens: {
      input: results.reduce((sum, result) => sum + result.inputTokens, 0),
      output: results.reduce((sum, result) => sum + result.outputTokens, 0),
    },
    byLabel: breakdown(results),
  };
  return report;
}

// One report per prompt_version, so a new prompt can be read next to the old one (FR-AI-05).
export function buildReports(results: readonly CaseResult[], options: BuildReportOptions): PromptVersionReport[] {
  const versions = [...new Set(results.map((result) => result.promptVersion))].sort();
  return versions.map((version) =>
    reportFor(
      version,
      results.filter((result) => result.promptVersion === version),
      options,
    ),
  );
}

export function writeReports(directory: string, reports: readonly PromptVersionReport[]): string[] {
  mkdirSync(directory, { recursive: true });
  return reports.map((report) => {
    const file = path.join(directory, `${report.promptVersion}.${report.provider}.json`);
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    return file;
  });
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

export function formatReport(report: PromptVersionReport): string {
  const lines = [
    `prompt_version ${report.promptVersion} (${report.provider}${report.synthetic ? ", synthetic cases" : ""})`,
    `  cases ${String(report.cases)}: passed ${String(report.passed)}, ` +
      `rejected ${String(report.rejected)}, errors ${String(report.errors)}`,
    `  verifier pass ${percent(report.verifierPassRate)}, reject ${percent(report.verifierRejectRate)}, ` +
      `first-pass ${percent(report.firstPassRate)}, retry ${percent(report.retryRate)}`,
    `  verdict fits reference label ${percent(report.verdictAlignedRate)}, ` +
      `counter evidence ${percent(report.counterEvidenceRate)}, ` +
      `forbidden scale ${String(report.forbiddenScaleViolations)}`,
    `  cost ${report.costUsd.total} USD, tokens in ${String(report.tokens.input)}, ` +
      `out ${String(report.tokens.output)}, ` +
      `latency mean ${String(report.latencyMs.mean)} ms, p95 ${String(report.latencyMs.p95)} ms`,
  ];
  const reasons = Object.entries(report.rejectionReasons).map(([code, count]) => `${code} ${String(count)}`);
  if (reasons.length > 0) lines.push(`  rejection reasons: ${reasons.join(", ")}`);
  for (const [label, row] of Object.entries(report.byLabel)) {
    lines.push(
      `  ${label}: ${String(row.cases)} cases, ${String(row.passed)} passed, ${String(row.rejected)} rejected, ` +
        `${String(row.verdictAligned)} fit`,
    );
  }
  return lines.join("\n");
}
