const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const HOURS_PER_DAY = 24;

// Reporting Dates and Hours are Asia/Ho_Chi_Minh, which is UTC+7 all year (spec 3, glossary Reporting Date).
export const REPORTING_UTC_OFFSET_MINUTES = 7 * 60;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(date: string): number {
  const match = DATE_PATTERN.exec(date);
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  if (match === null || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RangeError(`not a calendar date: ${date}`);
  }
  return Date.UTC(year, month - 1, day);
}

export function assertCalendarDate(date: string): string {
  parseDate(date);
  return date;
}

function formatDate(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

function positiveModulo(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

export function shiftDate(date: string, days: number): string {
  return formatDate(parseDate(date) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDate(to) - parseDate(from)) / DAY_MS);
}

export function reportingDayStart(date: string): number {
  return parseDate(date) - REPORTING_UTC_OFFSET_MINUTES * MINUTE_MS;
}

export function reportingDateOf(instantMs: number): string {
  return formatDate(instantMs + REPORTING_UTC_OFFSET_MINUTES * MINUTE_MS);
}

type WallClockPart = "year" | "month" | "day" | "hour" | "minute" | "second";

// Wall clock of one IANA time zone. Google Ads reports `segments.date` and `segments.hour` in the Ad Account time zone,
// so every conversion to a Reporting Hour goes through here. `Intl` carries the daylight saving rules.
export class ZoneClock {
  private readonly format: Intl.DateTimeFormat;
  private readonly instantCache = new Map<string, number[]>();

  constructor(readonly timeZone: string) {
    this.format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  offsetMinutes(instantMs: number): number {
    const wall = this.wallClock(instantMs);
    const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
    return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / MINUTE_MS);
  }

  localDate(instantMs: number): string {
    const wall = this.wallClock(instantMs);
    return formatDate(Date.UTC(wall.year, wall.month - 1, wall.day));
  }

  // Zero instants: the local hour never happened (clocks went forward). Two: it happened twice (clocks went back).
  instantsOf(date: string, hour: number): number[] {
    const key = `${date}T${String(hour)}`;
    const cached = this.instantCache.get(key);
    if (cached) {
      return cached;
    }
    const wall = parseDate(date) + hour * HOUR_MS;
    const offsets = new Set([this.offsetMinutes(wall - DAY_MS), this.offsetMinutes(wall + DAY_MS)]);
    const instants = [...offsets]
      .map((offset) => ({ offset, instant: wall - offset * MINUTE_MS }))
      .filter(({ offset, instant }) => this.offsetMinutes(instant) === offset)
      .map(({ instant }) => instant)
      .sort((left, right) => left - right);
    this.instantCache.set(key, instants);
    return instants;
  }

  private wallClock(instantMs: number): Record<WallClockPart, number> {
    const wall: Partial<Record<WallClockPart, number>> = {};
    for (const part of this.format.formatToParts(instantMs)) {
      if (part.type !== "literal") {
        wall[part.type as WallClockPart] = Number(part.value);
      }
    }
    const { year, month, day, hour, minute, second } = wall;
    if (
      year === undefined ||
      month === undefined ||
      day === undefined ||
      hour === undefined ||
      minute === undefined ||
      second === undefined
    ) {
      throw new Error(`cannot read the wall clock of ${this.timeZone}`);
    }
    return { year, month, day, hour, minute, second };
  }
}

export interface LocalDateWindow {
  from: string;
  to: string;
}

// The Ad Account local dates that overlap one Reporting Date: the range to ask Google for.
export function localDateWindow(date: string, zone: ZoneClock): LocalDateWindow {
  const start = reportingDayStart(date);
  return { from: zone.localDate(start), to: zone.localDate(start + DAY_MS - 1) };
}

// The Reporting Hours of `date` that Google has finished reporting. A Reporting Hour is ended when the next one starts;
// an account whose zone is offset by a part of an hour starts its Google hours that much later, so it waits as long.
export function completedReportingHours(date: string, zone: ZoneClock, nowMs: number): number[] {
  const start = reportingDayStart(date);
  const hours: number[] = [];
  for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
    const slotEnd = start + (hour + 1) * HOUR_MS;
    const shiftMinutes = positiveModulo(zone.offsetMinutes(slotEnd - 1) - REPORTING_UTC_OFFSET_MINUTES, 60);
    if (nowMs >= slotEnd + shiftMinutes * MINUTE_MS) {
      hours.push(hour);
    }
  }
  return hours;
}

// The Reporting Hours of `date` that one Google hour (local date and hour) starts in: none when it falls on another
// Reporting Date or never happened, two when the hour was repeated.
export function reportingHoursOf(zone: ZoneClock, date: string, localDate: string, localHour: number): number[] {
  const start = reportingDayStart(date);
  const hours: number[] = [];
  for (const instant of zone.instantsOf(localDate, localHour)) {
    const hour = Math.floor((instant - start) / HOUR_MS);
    if (hour >= 0 && hour < HOURS_PER_DAY) {
      hours.push(hour);
    }
  }
  return hours;
}

export function isLocalDayComplete(date: string, zone: ZoneClock, nowMs: number): boolean {
  const nextDay = shiftDate(date, 1);
  const midnight = zone.instantsOf(nextDay, 0).at(-1) ?? zone.instantsOf(nextDay, 1).at(-1);
  return midnight !== undefined && nowMs >= midnight;
}
