export const OS_VALUES = ["all", "android", "ios"] as const;
export const PLATFORM_VALUES = ["all", "meta", "google", "tiktok"] as const;
export const RANGE_VALUES = ["7d", "14d", "30d", "90d"] as const;
export const MAX_RANGE_DAYS = 92;

export type OsFilter = (typeof OS_VALUES)[number];
export type PlatformFilter = (typeof PLATFORM_VALUES)[number];
export type RangePreset = (typeof RANGE_VALUES)[number];
export type RangeFilter = RangePreset | "custom";

export interface DateWindow {
  from: string;
  to: string;
}

export interface FilterState {
  app: string;
  os: OsFilter;
  platform: PlatformFilter;
  range: RangeFilter;
  window?: DateWindow | undefined;
}

export interface FilterSearch {
  app?: string | undefined;
  os?: OsFilter | undefined;
  platform?: PlatformFilter | undefined;
  range?: RangePreset | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export const DEFAULT_FILTERS: FilterState = { app: "all", os: "all", platform: "all", range: "30d" };
export const LISTING_RANGE: RangePreset = "14d";

const REPORTING_TIME_ZONE = "Asia/Ho_Chi_Minh";
const APP_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const isoDay = (utcMidnight: number): string => new Date(utcMidnight).toISOString().slice(0, 10);

const pick = <T extends string>(values: readonly T[], raw: unknown, fallback: T): T =>
  typeof raw === "string" ? (values.find((value) => value === raw) ?? fallback) : fallback;

const parseDay = (value: unknown): number | null => {
  if (typeof value !== "string" || !ISO_DAY_PATTERN.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) || isoDay(time) !== value ? null : time;
};

export const countDays = (window: DateWindow): number =>
  Math.round((Date.parse(`${window.to}T00:00:00Z`) - Date.parse(`${window.from}T00:00:00Z`)) / DAY_MS) + 1;

export type WindowError = "required" | "order" | "tooLong" | "future";

export const validateWindow = (window: DateWindow, latest: string): WindowError | null => {
  const from = parseDay(window.from);
  const to = parseDay(window.to);
  if (from === null || to === null) return "required";
  if (from > to) return "order";
  if (window.to > latest) return "future";
  if (countDays(window) > MAX_RANGE_DAYS) return "tooLong";
  return null;
};

const parseWindow = (search: Readonly<Record<string, unknown>>): DateWindow | null => {
  const { from, to } = search;
  if (typeof from !== "string" || typeof to !== "string") return null;
  const start = parseDay(from);
  const end = parseDay(to);
  if (start === null || end === null || start > end) return null;
  return countDays({ from, to }) > MAX_RANGE_DAYS ? null : { from, to };
};

export const parseFilters = (
  search: Readonly<Record<string, unknown>>,
  defaultRange: RangePreset = "30d",
): FilterState => {
  const app = typeof search["app"] === "string" && APP_ID_PATTERN.test(search["app"]) ? search["app"] : "all";
  const window = parseWindow(search);
  return {
    app,
    os: pick(OS_VALUES, search["os"], DEFAULT_FILTERS.os),
    platform: pick(PLATFORM_VALUES, search["platform"], DEFAULT_FILTERS.platform),
    ...(window === null
      ? { range: pick<RangePreset>(RANGE_VALUES, search["range"], defaultRange) }
      : { range: "custom" as const, window }),
  };
};

const nonDefault = <T>(value: T, fallback: T): T | undefined => (value === fallback ? undefined : value);

// The default range differs by page, so a link to another page passes null to write the range out and keep the window.
export const filtersToSearch = (
  filters: FilterState,
  defaultRange: RangeFilter | null = DEFAULT_FILTERS.range,
): FilterSearch => {
  const custom = filters.range === "custom" ? filters.window : undefined;
  return {
    app: nonDefault(filters.app, DEFAULT_FILTERS.app),
    os: nonDefault(filters.os, DEFAULT_FILTERS.os),
    platform: nonDefault(filters.platform, DEFAULT_FILTERS.platform),
    range: filters.range === "custom" || filters.range === defaultRange ? undefined : filters.range,
    from: custom?.from,
    to: custom?.to,
  };
};

// Keeps a valid range even when it equals a default: only the page knows which default applies.
export const cleanFilterSearch = (search: Readonly<Record<string, unknown>>): FilterSearch => {
  const filters = parseFilters(search);
  return filtersToSearch(filters, filters.range === search["range"] ? null : filters.range);
};

const dayCount = (range: RangePreset): number => Number.parseInt(range, 10);

const reportingDay = (instant: Date): number => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORTING_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
};

// The Mobile team reads today's figures as they arrive, so the window ends on the current reporting day.
export const resolveRange = (range: RangePreset, now: Date = new Date()): DateWindow => {
  const today = reportingDay(now);
  return { from: isoDay(today - (dayCount(range) - 1) * DAY_MS), to: isoDay(today) };
};

export const latestReportingDay = (now: Date = new Date()): string => isoDay(reportingDay(now));

export const filterWindow = (filters: FilterState, now?: Date): DateWindow =>
  filters.range === "custom" && filters.window !== undefined
    ? filters.window
    : resolveRange(filters.range === "custom" ? "30d" : filters.range, now);

const shortDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const formatRangeCaption = (window: DateWindow): string => `${shortDay(window.from)}–${shortDay(window.to)}`;
