const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const HOURS_PER_DAY = 24;

// Reporting Dates and Hours are Asia/Ho_Chi_Minh, which is UTC+7 all year (glossary Reporting Date).
const REPORTING_OFFSET_MS = 7 * HOUR_MS;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(date: string): number {
  const match = DATE_PATTERN.exec(date);
  const utc = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : Number.NaN;
  if (Number.isNaN(utc) || formatDate(utc) !== date) {
    throw new RangeError(`not a calendar date: ${date}`);
  }
  return utc;
}

function formatDate(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

export function reportingDateOf(instantMs: number): string {
  return formatDate(instantMs + REPORTING_OFFSET_MS);
}

export function reportingHourOf(instantMs: number): number {
  return new Date(instantMs + REPORTING_OFFSET_MS).getUTCHours();
}

export function shiftDate(date: string, days: number): string {
  return formatDate(parseDate(date) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDate(to) - parseDate(from)) / DAY_MS);
}

export function dateRange(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let date = from; daysBetween(date, to) >= 0; date = shiftDate(date, 1)) {
    dates.push(date);
  }
  return dates;
}

export function hourStartMs(date: string, hour: number): number {
  return parseDate(date) - REPORTING_OFFSET_MS + hour * HOUR_MS;
}

// The Reporting Hours of a date whose data should be there: an hour counts once it has ended and the grace for the
// platform to settle it has passed.
export function elapsedHours(date: string, nowMs: number, graceMs: number): number[] {
  const hours: number[] = [];
  for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
    if (hourStartMs(date, hour) + HOUR_MS + graceMs <= nowMs) {
      hours.push(hour);
    }
  }
  return hours;
}
