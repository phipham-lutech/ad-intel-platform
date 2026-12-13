const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const REPORTING_OFFSET_HOURS = 7;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface DateRange {
  since: string;
  until: string;
}

function parseDate(date: string): number {
  const match = DATE_PATTERN.exec(date);
  if (!match) {
    throw new RangeError(`not a calendar date: ${date}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatDate(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

// The instant a Reporting Date starts: 00:00 in UTC+7.
function reportingDateStart(date: string): number {
  return parseDate(date) - REPORTING_OFFSET_HOURS * MS_PER_HOUR;
}

export function reportingDateOf(instant: Date): string {
  return formatDate(instant.getTime() + REPORTING_OFFSET_HOURS * MS_PER_HOUR);
}

export function addDays(date: string, days: number): string {
  return formatDate(parseDate(date) + days * MS_PER_DAY);
}

export function dayDiff(later: string, earlier: string): number {
  return Math.round((parseDate(later) - parseDate(earlier)) / MS_PER_DAY);
}

// Reporting Hours (UTC+7) of a Reporting Date that have already begun at `now`.
export function startedReportingHours(date: string, now: Date): number[] {
  const start = reportingDateStart(date);
  const hours: number[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    if (start + hour * MS_PER_HOUR <= now.getTime()) {
      hours.push(hour);
    }
  }
  return hours;
}

export function validTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function localDate(instant: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

// The calendar dates, in the Ad Account time zone, that cover every hour of a Reporting Date. Meta takes a time_range
// in the Ad Account's own calendar, so a Reporting Date of UTC+7 spans two of its dates unless the zone is UTC+7.
export function localDateRange(timeZone: string, reportingDate: string): DateRange {
  const start = reportingDateStart(reportingDate);
  return { since: localDate(start, timeZone), until: localDate(start + MS_PER_DAY - 1, timeZone) };
}
