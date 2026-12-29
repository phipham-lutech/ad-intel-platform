import { shortDate } from "./figures";

const DAY_MS = 86_400_000;

const dayNumber = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;

type Range = { first: string; last: string; days: number };

export type DayRanges = { text: string; hidden: number };

// Days arrive oldest first. Neighbours are joined, so a week without data reads as one range instead of seven dates;
// past the limit only the number of days left out is kept.
export const dayRanges = (days: readonly string[], limit = 4): DayRanges => {
  const ranges: Range[] = [];
  for (const day of days) {
    const current = ranges.at(-1);
    if (current !== undefined && dayNumber(day) === dayNumber(current.last) + 1) {
      current.last = day;
      current.days += 1;
    } else {
      ranges.push({ first: day, last: day, days: 1 });
    }
  }
  const label = ({ first, last }: Range) =>
    first === last ? shortDate(first) : `${shortDate(first)}–${shortDate(last)}`;
  return {
    text: ranges.slice(0, limit).map(label).join(", "),
    hidden: ranges.slice(limit).reduce((sum, range) => sum + range.days, 0),
  };
};
