const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const REPORTING_OFFSET_MS = 7 * HOUR_MS;

const STAT_TIME = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;

export interface ReportingSlot {
  date: string;
  hour: number;
}

export interface LocalStamp {
  date: string;
  hour: number;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function formatDate(ms: number): string {
  const day = new Date(ms);
  return `${pad(day.getUTCFullYear(), 4)}-${pad(day.getUTCMonth() + 1, 2)}-${pad(day.getUTCDate(), 2)}`;
}

function dateStartMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

export function isCalendarDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && formatDate(dateStartMs(date)) === date;
}

export function isKnownTimezone(timezone: string): boolean {
  try {
    formatterOf(timezone);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: string, days: number): string {
  return formatDate(dateStartMs(date) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((dateStartMs(to) - dateStartMs(from)) / DAY_MS);
}

// Reporting Dates and Hours are UTC+7 all year, so the grid is a fixed shift of the UTC instant.
export function reportingSlotOf(instantMs: number): ReportingSlot {
  const shifted = instantMs + REPORTING_OFFSET_MS;
  return { date: formatDate(shifted), hour: new Date(shifted).getUTCHours() };
}

export function reportingDateOf(now: Date): string {
  return reportingSlotOf(now.getTime()).date;
}

// Reporting Hours of a Reporting Date that have fully elapsed: all 24 for a past date, those before the current hour
// for today, none for a date that has not started. An hour still in progress has no final data to be marked ok.
export function completedReportingHours(reportingDate: string, now: Date): number[] {
  const today = reportingSlotOf(now.getTime());
  const elapsed = daysBetween(today.date, reportingDate);
  if (elapsed > 0) {
    return [];
  }
  const count = elapsed === 0 ? today.hour : 24;
  return Array.from({ length: count }, (_, hour) => hour);
}

export function parseStatTime(label: string): LocalStamp | null {
  const match = STAT_TIME.exec(label);
  if (!match) {
    return null;
  }
  const [, year = "", month = "", day = "", hour = "0"] = match;
  const monthValue = Number(month);
  const dayValue = Number(day);
  if (Number(hour) > 23 || monthValue < 1 || monthValue > 12 || dayValue < 1 || dayValue > 31) {
    return null;
  }
  return { date: `${year}-${month}-${day}`, hour: Number(hour) };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timezone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timezone);
  if (cached) {
    return cached;
  }
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatters.set(timezone, created);
  return created;
}

function partOf(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  return Number(parts.find((part) => part.type === type)?.value ?? "0");
}

function wallClockMs(timezone: string, instantMs: number): number {
  const parts = formatterOf(timezone).formatToParts(new Date(instantMs));
  return Date.UTC(
    partOf(parts, "year"),
    partOf(parts, "month") - 1,
    partOf(parts, "day"),
    partOf(parts, "hour"),
    partOf(parts, "minute"),
    partOf(parts, "second"),
  );
}

function offsetMs(timezone: string, instantMs: number): number {
  return wallClockMs(timezone, instantMs) - Math.floor(instantMs / 1000) * 1000;
}

export function localDateOf(timezone: string, instantMs: number): string {
  return formatDate(wallClockMs(timezone, instantMs));
}

// The Reporting Slots a local hour of the Ad Account starts in. Normally one; none when the clocks went forward over
// that hour; two (in time order) when the clocks went back and the platform labels both hours the same. Rust owns the
// real placement of every row, this only tells which Reporting Date a row belongs to for the pull.
export function localHourSlots(timezone: string, date: string, hour: number): ReportingSlot[] {
  const wallMs = dateStartMs(date) + hour * HOUR_MS;
  const offsets = new Set([offsetMs(timezone, wallMs - DAY_MS), offsetMs(timezone, wallMs + DAY_MS)]);
  const instants = [...offsets]
    .map((offset) => wallMs - offset)
    .filter((instant) => wallClockMs(timezone, instant) === wallMs)
    .sort((left, right) => left - right);
  return instants.map(reportingSlotOf);
}

// The Ad Account calendar dates that together hold every hour of one Reporting Date, in order.
export function localDatesCovering(timezone: string, reportingDate: string): string[] {
  const startMs = dateStartMs(reportingDate) - REPORTING_OFFSET_MS;
  const first = localDateOf(timezone, startMs);
  const last = localDateOf(timezone, startMs + DAY_MS - 1);
  const dates = [first];
  for (let next = first; next < last;) {
    next = addDays(next, 1);
    dates.push(next);
  }
  return dates;
}
