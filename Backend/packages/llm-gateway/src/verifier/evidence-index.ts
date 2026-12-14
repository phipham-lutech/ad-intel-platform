import { dayMonthKey, decimalFromCount, decimalFromString } from "./numbers";

import type { Decimal } from "./numbers";
import type { evidencePackV1 } from "@adintel/contracts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FailedGate {
  readonly gate: string;
  readonly evidenceId: string;
}

// What the verifier may check text against, derived once from the Evidence Pack.
export interface EvidenceIndex {
  readonly knownIds: ReadonlySet<string>;
  // Figures a statement is allowed to quote when it cites this id.
  readonly figuresOf: (id: string) => readonly Decimal[];
  // Figures every statement may quote: cohort age, window length, calendar parts.
  readonly commonFigures: readonly Decimal[];
  readonly cohortDays: ReadonlySet<number>;
  // Ngày trong pack dạng YYYY-MM-DD, và cùng các ngày đó dạng khoá ngày/tháng của dayMonthKey.
  readonly dates: ReadonlySet<string>;
  readonly dayMonths: ReadonlySet<string>;
  // Gates other than G5 that did not pass.
  readonly failedGates: readonly FailedGate[];
}

function collect(values: readonly (string | number | null)[]): Decimal[] {
  const figures: Decimal[] = [];
  for (const value of values) {
    if (value === null) continue;
    const figure = typeof value === "number" ? decimalFromCount(value) : decimalFromString(value);
    if (figure !== null) figures.push(figure);
  }
  return figures;
}

function cohortDay(age: string | null): number | null {
  return age === null ? null : Number(age.slice(1));
}

function dayMonthOf(date: string): string {
  const [, month = 0, day = 0] = date.split("-").map(Number);
  return dayMonthKey(day, month);
}

function windowDays(window: { readonly from: string; readonly to: string }): number {
  return Math.round((Date.parse(window.to) - Date.parse(window.from)) / DAY_MS) + 1;
}

export function indexPack(pack: evidencePackV1.EvidencePack): EvidenceIndex {
  const figures = new Map<string, Decimal[]>();
  const cohortDays = new Set<number>();
  const dates = new Set<string>([pack.subject.eval_date]);
  const common: number[] = [];

  const subjectDay = cohortDay(pack.subject.cohort_age);
  if (subjectDay !== null) cohortDays.add(subjectDay);

  for (const fact of pack.facts) {
    figures.set(fact.id, collect([fact.value, fact.peer_percentile]));
    const day = cohortDay(fact.cohort_age);
    if (day !== null) cohortDays.add(day);
    dates.add(fact.window.from);
    dates.add(fact.window.to);
    common.push(windowDays(fact.window));
  }
  for (const gate of pack.gates) figures.set(gate.id, collect([gate.observed, gate.threshold]));
  for (const insight of pack.insights) {
    figures.set(
      insight.id,
      collect([insight.lift, insight.ci_low, insight.ci_high, insight.with_n, insight.without_n]),
    );
  }

  return {
    knownIds: new Set(figures.keys()),
    figuresOf: (id) => figures.get(id) ?? [],
    commonFigures: collect([...cohortDays, ...common]),
    cohortDays,
    dates,
    dayMonths: new Set([...dates].map(dayMonthOf)),
    failedGates: pack.gates
      .filter((gate) => gate.gate !== "G5" && !gate.passed)
      .map((gate) => ({ gate: gate.gate, evidenceId: gate.id })),
  };
}
