import type { DailyRow } from "../api";

export const AGE_ORDER = ["d0", "d1", "d3", "d7", "d14", "d30"];

export const ageRank = (age: string | null): number | null => (age === null ? null : AGE_ORDER.indexOf(age));

// The totals carry no single Dn age because each day is read at the latest age it has; show the span of the days
export function dnAgeSpan(days: readonly Pick<DailyRow, "dn_age">[]): string | null {
  const ranks = days.map((day) => ageRank(day.dn_age)).filter((rank): rank is number => rank !== null && rank >= 0);
  if (ranks.length === 0) return null;
  const low = AGE_ORDER[Math.min(...ranks)]?.toUpperCase() ?? "";
  const high = AGE_ORDER[Math.max(...ranks)]?.toUpperCase() ?? "";
  return low === high ? low : `${low}–${high}`;
}
