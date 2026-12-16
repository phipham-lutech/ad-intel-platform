const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const QUARTER_MS = 900_000;
const REPORTING_OFFSET_MS = 7 * HOUR_MS;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(value: string): boolean {
  return ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function dayStart(day: string): number {
  if (!isIsoDay(day)) {
    throw new RangeError(`not a YYYY-MM-DD day: ${day}`);
  }
  return Date.parse(`${day}T00:00:00Z`);
}

// Reporting Date of an instant: the calendar day in UTC+7 (spec 7.6 counts T-0 in the reporting timezone).
export function reportingDay(instant: Date): string {
  return new Date(instant.getTime() + REPORTING_OFFSET_MS).toISOString().slice(0, 10);
}

// `YYYY-MM-DDTHHMM` of the UTC+7 quarter hour holding the instant; one value per 15 minute mmp-hot run.
export function reportingQuarterBucket(instant: Date): string {
  const local = instant.getTime() + REPORTING_OFFSET_MS;
  const iso = new Date(local - (local % QUARTER_MS)).toISOString();
  return `${iso.slice(0, 13)}${iso.slice(14, 16)}`;
}

// `YYYY-MM-DDTHH` of the UTC+7 hour holding the instant; one value per hourly by-country mmp-hot pull.
export function reportingHourBucket(instant: Date): string {
  return new Date(instant.getTime() + REPORTING_OFFSET_MS).toISOString().slice(0, 13);
}

export function addDays(day: string, delta: number): string {
  return new Date(dayStart(day) + delta * DAY_MS).toISOString().slice(0, 10);
}

// Every day from `from` to `to`, both included, oldest first; empty when the range is reversed.
export function dateRange(from: string, to: string): string[] {
  const days: string[] = [];
  for (let at = dayStart(from); at <= dayStart(to); at += DAY_MS) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}
