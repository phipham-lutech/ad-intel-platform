import { z } from "zod";

import { AttributeValue, CreativeAttribute, RankingMetric } from "./analytics.types";
import { parseBody } from "../iam/auth/auth.schemas";

import type { CohortAge } from "./analytics.types";

// The columns the dashboard shows are Cohort d7 (roas_d7); a different age is a Phase 2 control.
export const PRIMARY_COHORT_AGE: CohortAge = "d7";
export const MAX_RANGE_DAYS = 92;
export const DEFAULT_RANGE_DAYS = 30;
export const DEFAULT_LIMIT = 50;
// Spend in USD a Creative needs in the range to be a Winning Pattern candidate (spec Creative Attribute Intelligence).
export const DEFAULT_MIN_SPEND = "100";
// Spend in USD a Creative needs in the range to be compared by Creative Cost: below it a few installs set the CPI.
export const DEFAULT_COST_MIN_SPEND = "20";
export const MAX_LIMIT = 200;
const VIETNAM_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

const GUID = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
  .transform((value) => value.toLowerCase());

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const DATE = z.string().refine(calendarDate);
const PLATFORM = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const OS = z.enum(["android", "ios"]);
const LABEL = z.enum(["learning", "candidate", "winner", "fatigued", "underperform"]);
const ORDER = z.enum(["asc", "desc"]);
const COHORT_AGE = z.enum(["d0", "d1", "d3", "d7", "d14", "d30"]);
const MONEY = z
  .string()
  .max(40)
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const LIMIT = z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// Reporting Dates are in Asia/Ho_Chi_Minh (UTC+7): the day a request is made is the day there, not in UTC.
export function reportingToday(now: Date): string {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
}

function withinRange(range: { from: string; to: string }): boolean {
  return range.from <= range.to && range.to <= shiftDate(range.from, MAX_RANGE_DAYS - 1);
}

const RANGE_ISSUE = { path: ["to"] };

export const overviewQuerySchema = z
  .object({
    app: GUID.optional(),
    os: z.enum(["android", "ios", "all"]).default("all"),
    platform: PLATFORM.optional(),
    from: DATE,
    to: DATE,
  })
  .refine(withinRange, RANGE_ISSUE);

export const campaignListQuerySchema = z
  .object({
    app_id: GUID.optional(),
    os: OS.optional(),
    platform: PLATFORM.optional(),
    from: DATE,
    to: DATE,
    label: LABEL.optional(),
    q: z.string().min(1).max(200).optional(),
    sort: z.enum(["spend", "cpi", "roas_d7", "score", "opportunity", "name"]).default("spend"),
    order: ORDER.default("desc"),
    cursor: z.string().min(1).max(512).optional(),
    limit: LIMIT,
  })
  .refine((query) => query.from <= query.to, RANGE_ISSUE);

export const creativeListQuerySchema = z
  .object({
    app_id: GUID.optional(),
    os: OS.optional(),
    platform: PLATFORM.optional(),
    from: DATE,
    to: DATE,
    label: LABEL.optional(),
    attribute: CreativeAttribute.optional(),
    attribute_value: AttributeValue.optional(),
    missing_attributes: z.stringbool().optional(),
    q: z.string().min(1).max(200).optional(),
    sort: z.enum(["spend", "ipm", "hook_rate", "score", "name"]).default("spend"),
    order: ORDER.default("desc"),
    cursor: z.string().min(1).max(512).optional(),
    limit: LIMIT,
  })
  .refine((query) => query.from <= query.to, RANGE_ISSUE)
  // Contract v1 has no filter for Creatives without trusted Attributes. Refusing is better than a page that ignores it.
  .refine((query) => query.missing_attributes !== true, { path: ["missing_attributes"] })
  .refine((query) => (query.attribute === undefined) === (query.attribute_value === undefined), {
    path: ["attribute_value"],
  });

export const creativeSummaryQuerySchema = z
  .object({ app_id: GUID.optional(), os: OS.optional(), platform: PLATFORM.optional(), from: DATE, to: DATE })
  .refine((query) => query.from <= query.to, RANGE_ISSUE);

export const campaignDetailQuerySchema = z
  .object({ from: DATE.optional(), to: DATE.optional() })
  .refine((query) => (query.from === undefined) === (query.to === undefined), RANGE_ISSUE)
  .refine(
    (query) => query.from === undefined || query.to === undefined || withinRange({ from: query.from, to: query.to }),
    RANGE_ISSUE,
  );

export const attributePerformanceQuerySchema = z
  .object({
    app_id: GUID.optional(),
    os: OS.optional(),
    platform: PLATFORM.optional(),
    from: DATE,
    to: DATE,
    cohort_age: COHORT_AGE.default(PRIMARY_COHORT_AGE),
    attribute: CreativeAttribute.optional(),
  })
  .refine(withinRange, RANGE_ISSUE);

export const winningPatternQuerySchema = z
  .object({
    from: DATE,
    to: DATE,
    ranking: RankingMetric.default("roas"),
    min_spend: MONEY.default(DEFAULT_MIN_SPEND),
    platform: PLATFORM.optional(),
    cohort_age: COHORT_AGE.default(PRIMARY_COHORT_AGE),
  })
  .refine(withinRange, RANGE_ISSUE);

export const creativeCostQuerySchema = z
  .object({
    from: DATE,
    to: DATE,
    platform: PLATFORM.optional(),
    min_spend: MONEY.default(DEFAULT_COST_MIN_SPEND),
  })
  .refine(withinRange, RANGE_ISSUE);

export type OverviewQueryInput = z.output<typeof overviewQuerySchema>;
export type CampaignListQueryInput = z.output<typeof campaignListQuerySchema>;
export type CreativeListQueryInput = z.output<typeof creativeListQuerySchema>;

export function parseQuery<T extends z.ZodType>(schema: T, raw: unknown): z.output<T> {
  return parseBody(schema, raw ?? {});
}

export function parseCampaignId(raw: string): string | null {
  const parsed = GUID.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
