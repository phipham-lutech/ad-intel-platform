import { z } from "zod";

import { authErrors } from "../iam/auth/auth.errors";
import { parseBody } from "../iam/auth/auth.schemas";

const MAX_RANGE_DAYS = 366;
const MS_PER_DAY = 86_400_000;
const CURRENCY = /^[A-Z]{3}$/;
// numeric(20, 8): at most 12 integer digits and 8 decimals, strictly positive.
const RATE = /^(0\.[0-9]{0,7}[1-9]|[1-9][0-9]{0,11}(\.[0-9]{1,8})?)$/;
const DATE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

export function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

const calendarDate = z.string().refine(isCalendarDate);

export const fxListSchema = z
  .object({
    from: calendarDate,
    to: calendarDate,
    source_currency: z.string().regex(CURRENCY).optional(),
  })
  .refine((query) => query.from <= query.to, { path: ["to"] })
  .refine((query) => Date.parse(query.to) - Date.parse(query.from) < MAX_RANGE_DAYS * MS_PER_DAY, { path: ["to"] });

// An override is stored the way the daily job stores a rate: USD is the source and the Original Currency the target,
// the rate being Original Currency units per 1 USD. The opposite pair is refused instead of guessed.
export const fxOverrideSchema = z.object({
  source_currency: z.literal("USD"),
  target_currency: z
    .string()
    .regex(CURRENCY)
    .refine((currency) => currency !== "USD"),
  rate: z.string().regex(RATE),
});

export type FxListQuery = z.output<typeof fxListSchema>;
export type FxOverride = z.output<typeof fxOverrideSchema>;

export function parseRateDate(value: string): string {
  if (!isCalendarDate(value)) throw authErrors.validation("date");
  return value;
}

export function parseFxQuery(raw: unknown): FxListQuery {
  return parseBody(fxListSchema, raw);
}
