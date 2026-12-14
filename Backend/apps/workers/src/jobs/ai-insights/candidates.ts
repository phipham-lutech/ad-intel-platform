import { coverageKeyOfRow, directionOf, liftRowId, strengthOf } from "./lift-math";

import type { LiftBasis, LiftDirection, LiftRow } from "./types";

export interface Candidate {
  // E1..En inside one prompt.
  evidenceId: string;
  row: LiftRow;
  direction: LiftDirection;
  liftId: string;
}

// The Lift rows one prompt talks about: one App, OS, Ad Platform and basis. mmp and platform_only are never mixed.
export interface CandidateGroup {
  appId: string;
  os: "android" | "ios";
  platformCode: string;
  basis: LiftBasis;
  computedOn: string;
  candidates: Candidate[];
}

export interface SelectOptions {
  maxPerGroup: number;
  maxGroups: number;
}

function groupKey(row: LiftRow): string {
  return [row.appId, row.os, row.platformCode, row.basis].join("|");
}

// Notable rows that no Insight covers yet, grouped for one LLM call each. The strongest rows go first, and the groups
// with the strongest row go first, so a small budget is spent where the evidence is best.
export function selectCandidateGroups(
  rows: readonly LiftRow[],
  covered: ReadonlySet<string>,
  options: SelectOptions,
): CandidateGroup[] {
  const groups = new Map<string, { row: LiftRow; direction: LiftDirection; strength: number }[]>();
  for (const row of rows) {
    const direction = directionOf(row);
    if (direction === null || covered.has(coverageKeyOfRow(row, direction))) continue;
    const list = groups.get(groupKey(row)) ?? [];
    list.push({ row, direction, strength: strengthOf(row, direction) });
    groups.set(groupKey(row), list);
  }
  const ranked = [...groups.values()]
    .map((entries) => entries.sort((a, b) => b.strength - a.strength))
    .sort((a, b) => (b[0]?.strength ?? 0) - (a[0]?.strength ?? 0));
  return ranked.slice(0, options.maxGroups).flatMap((entries) => {
    const first = entries[0];
    if (first === undefined) return [];
    const { appId, os, platformCode, basis, computedOn } = first.row;
    const candidates = entries.slice(0, options.maxPerGroup).map((entry, index): Candidate => ({
      evidenceId: `E${String(index + 1)}`,
      row: entry.row,
      direction: entry.direction,
      liftId: liftRowId(entry.row),
    }));
    return [{ appId, os, platformCode, basis, computedOn, candidates }];
  });
}
