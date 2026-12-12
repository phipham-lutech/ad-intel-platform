export const OS_VALUES = ["all", "android", "ios"] as const;
export const PLATFORM_VALUES = ["all", "meta", "google", "tiktok"] as const;
export const RANGE_VALUES = ["7d", "14d", "30d", "90d"] as const;

export type OsFilter = (typeof OS_VALUES)[number];
export type PlatformFilter = (typeof PLATFORM_VALUES)[number];
export type RangeFilter = (typeof RANGE_VALUES)[number];

export interface FilterState {
  app: string;
  os: OsFilter;
  platform: PlatformFilter;
  range: RangeFilter;
}

export interface FilterSearch {
  app?: string | undefined;
  os?: OsFilter | undefined;
  platform?: PlatformFilter | undefined;
  range?: RangeFilter | undefined;
}

export const DEFAULT_FILTERS: FilterState = { app: "all", os: "all", platform: "all", range: "30d" };

const REPORTING_TIME_ZONE = "Asia/Ho_Chi_Minh";
const APP_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const DAY_MS = 86_400_000;

const pick = <T extends string>(values: readonly T[], raw: unknown, fallback: T): T =>
  typeof raw === "string" ? (values.find((value) => value === raw) ?? fallback) : fallback;

export const parseFilters = (search: Readonly<Record<string, unknown>>): FilterState => {
  const app = typeof search["app"] === "string" && APP_ID_PATTERN.test(search["app"]) ? search["app"] : "all";
  return {
    app,
    os: pick(OS_VALUES, search["os"], DEFAULT_FILTERS.os),
    platform: pick(PLATFORM_VALUES, search["platform"], DEFAULT_FILTERS.platform),
    range: pick(RANGE_VALUES, search["range"], DEFAULT_FILTERS.range),
  };
};

const nonDefault = <T>(value: T, fallback: T): T | undefined => (value === fallback ? undefined : value);

export const filtersToSearch = (filters: FilterState): FilterSearch => ({
  app: nonDefault(filters.app, DEFAULT_FILTERS.app),
  os: nonDefault(filters.os, DEFAULT_FILTERS.os),
  platform: nonDefault(filters.platform, DEFAULT_FILTERS.platform),
  range: nonDefault(filters.range, DEFAULT_FILTERS.range),
});

export interface DateWindow {
  from: string;
  to: string;
}

const dayCount = (range: RangeFilter): number => Number.parseInt(range, 10);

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

const isoDay = (utcMidnight: number): string => new Date(utcMidnight).toISOString().slice(0, 10);

export const resolveRange = (range: RangeFilter, now: Date = new Date()): DateWindow => {
  const yesterday = reportingDay(now) - DAY_MS;
  return { from: isoDay(yesterday - (dayCount(range) - 1) * DAY_MS), to: isoDay(yesterday) };
};

const shortDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const formatRangeCaption = (window: DateWindow): string => `${shortDay(window.from)}–${shortDay(window.to)}`;
