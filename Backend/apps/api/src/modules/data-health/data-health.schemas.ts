import { z } from "zod";

import { shiftDate } from "../analytics/analytics.queries";

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const MAX_HOUR_SYNC_ITEMS = 500;
// The hot window of the scheduler: an older day belongs to the full sync.
const HOUR_SYNC_MAX_AGE_DAYS = 7;
const PLATFORM = /^[a-z][a-z0-9_]*$/;

const page = {
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
};

export const gapQuerySchema = z.object({
  ...page,
  platform: z.string().regex(PLATFORM).optional(),
  ad_account_id: z.uuid().optional(),
});

export const freshnessQuerySchema = z.object({
  ...page,
  platform: z.string().regex(PLATFORM).optional(),
});

export const summaryQuerySchema = z.object({
  platform: z.string().regex(PLATFORM).optional(),
});

export const holdQuerySchema = gapQuerySchema.extend({
  status: z.enum(["open", "released"]).default("open"),
});

export const alertQuerySchema = z.object({
  ...page,
  kind: z
    .enum([
      "gap",
      "anomaly",
      "orphan_campaign",
      "untracked_account",
      "unmapped_campaign",
      "enrichment_down",
      "fx_provisional",
      "app_mapping_conflict",
      "credential_error",
      "ai_key_error",
    ])
    .optional(),
  status: z.enum(["open", "resolved"]).default("open"),
});

// The optional Ad Account to re-check; without one the whole tracked set is reconciled. Scope 'window' pulls today and
// yesterday first and then the older days of the window; 'today' pulls today only.
export const reconcileRequestSchema = z
  .object({ adAccountId: z.uuid().optional(), scope: z.enum(["window", "today"]).default("window") })
  .strict();

export type ReconcileScope = z.output<typeof reconcileRequestSchema>["scope"];

// Hours picked on the heatmap, one item per Ad Account and Reporting Date.
export const hourSyncRequestSchema = (today: string) =>
  z
    .object({
      items: z
        .array(
          z
            .object({
              ad_account_id: z.uuid(),
              reporting_date: z.iso
                .date()
                .refine((date) => date <= today && date >= shiftDate(today, -HOUR_SYNC_MAX_AGE_DAYS)),
              hours: z
                .array(z.number().int().min(0).max(23))
                .min(1)
                .max(24)
                .refine((hours) => new Set(hours).size === hours.length),
            })
            .strict(),
        )
        .min(1)
        .max(MAX_HOUR_SYNC_ITEMS),
    })
    .strict();

export type HourSyncItem = z.output<ReturnType<typeof hourSyncRequestSchema>>["items"][number];

export type GapQuery = z.output<typeof gapQuerySchema>;
export type FreshnessQuery = z.output<typeof freshnessQuerySchema>;
export type HoldQuery = z.output<typeof holdQuerySchema>;
export type AlertQuery = z.output<typeof alertQuerySchema>;
