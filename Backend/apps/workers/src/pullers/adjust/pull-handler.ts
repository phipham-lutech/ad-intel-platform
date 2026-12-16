import { AdjustClient, AdjustPlatformError, type FetchLike } from "@adintel/platform-clients";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";

import { BodyCapture } from "./body-capture";
import { isIsoDay } from "./dates";
import { cohortDaysOf, type AdjustProfile, type AdjustPullKind } from "./plan";
import { sliceReportByDay, type DaySlice, type SliceRowKey } from "./slice";
import { RateLimitedError, type PullContext, type PullHandler, type PullJobData } from "../../runtime";

import type { AdjustCredentialStore } from "./ports";
import type { IngestRawKind } from "../../runtime/contract";

const DEFAULT_RATE_LIMIT_RETRY_MS = 60_000;

const day = z.string().refine(isIsoDay);

const adjustPullSchema = z
  .object({
    platform: z.literal("adjust"),
    accountId: z.string().min(1),
    date: day,
    fromDate: day,
    kind: z.enum(["cohort", "skan", "cohort_country"]),
    profile: z.enum(["mmp_hot", "cohort_maturity", "backfill"]),
  })
  .refine((job) => job.fromDate <= job.date, { error: "fromDate is after date" });

type AdjustPullJob = z.output<typeof adjustPullSchema>;

export interface AdjustPullResult {
  appToken: string;
  kind: AdjustPullKind;
  profile: AdjustProfile;
  days: number;
  published: number;
  unchanged: number;
}

export interface AdjustPullHandlerDeps {
  credentials: AdjustCredentialStore;
  fetch?: FetchLike;
  // Adjust does not say how long to wait on a 429, so the delay is ours.
  rateLimitRetryMs?: number;
  // UNVERIFIED(SPK-002): whether the Report Service accepts the creative_id_network dimension for these apps.
  includeCreative?: boolean;
}

function ingestKindsOf(job: AdjustPullJob): IngestRawKind[] {
  if (job.kind === "skan" || job.kind === "cohort_country") {
    return [job.kind];
  }
  // UNVERIFIED(SPK-002): active_ad_revenue is read from the cohort rows; Adjust may need its own query by activity day
  return job.profile === "mmp_hot" ? ["cohort", "active_ad_revenue"] : ["cohort"];
}

async function translate(error: unknown, deps: AdjustPullHandlerDeps): Promise<Error> {
  if (!(error instanceof AdjustPlatformError)) {
    return error instanceof Error ? error : new Error(String(error));
  }
  switch (error.reason) {
    case "ADJUST_RATE_LIMITED":
      return new RateLimitedError(deps.rateLimitRetryMs ?? DEFAULT_RATE_LIMIT_RETRY_MS);
    case "ADJUST_TOKEN_REJECTED":
      await deps.credentials.markRejected(error.reason);
      return new UnrecoverableError(error.message);
    case "ADJUST_REQUEST_REJECTED":
      return new UnrecoverableError(error.message);
    default:
      return error;
  }
}

async function fetchSlices(job: AdjustPullJob, token: string, deps: AdjustPullHandlerDeps): Promise<DaySlice[]> {
  const capture = new BodyCapture(deps.fetch ?? fetch);
  const client = new AdjustClient({ fetch: capture.fetch });
  const query = { appTokens: [job.accountId], fromDay: job.fromDate, toDay: job.date };
  let keys: SliceRowKey[];
  if (job.kind === "cohort") {
    const rows = await client.fetchReport(token, {
      ...query,
      cohortDays: cohortDaysOf(job.profile),
      includeCreative: deps.includeCreative === true,
    });
    keys = rows.map((row) => ({
      day: row.day,
      sortKey: [row.os_name, row.campaign_id_network, row.creative_id_network ?? ""].join("|"),
    }));
  } else if (job.kind === "cohort_country") {
    // No Creative here: Creative times country multiplies the rows past what the report needs.
    const rows = await client.fetchReport(token, {
      ...query,
      cohortDays: cohortDaysOf(job.profile),
      includeCountry: true,
    });
    keys = rows.map((row) => ({
      day: row.day,
      sortKey: [row.os_name, row.campaign_id_network, row.country_code ?? ""].join("|"),
    }));
  } else {
    // UNVERIFIED(SPK-002): the day of a SKAN row is taken as the postback day, as the fixture ios-skan-late-48h assumes
    const rows = await client.fetchSkan(token, query);
    keys = rows.map((row) => ({ day: row.day, sortKey: row.campaign_id_network }));
  }
  if (capture.body === null) {
    throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: "không giữ được body" });
  }
  return sliceReportByDay(capture.body, keys, { from: job.fromDate, to: job.date });
}

async function ingestSlices(job: AdjustPullJob, slices: readonly DaySlice[], context: PullContext) {
  let published = 0;
  let unchanged = 0;
  for (const slice of slices) {
    for (const kind of ingestKindsOf(job)) {
      const result = await context.ingest({
        source: "adjust",
        accountId: job.accountId,
        kind,
        reportingDate: slice.day,
        hours: [],
        hourlyUnavailable: false,
        fxProvisional: false,
        payload: slice.payload,
      });
      if (result.status === "published") {
        published += 1;
      } else {
        unchanged += 1;
      }
    }
  }
  return { published, unchanged };
}

// One pull is one app (the Adjust app token is the account) over one date range. The range is read with a single
// Report Service call and stored as one Raw Payload per day; the data-core consumer writes the facts. Writing the
// watermarks is the consumer's job after it stored the rows.
export function createAdjustPullHandler(deps: AdjustPullHandlerDeps): PullHandler<AdjustPullResult> {
  return async (data: PullJobData, context: PullContext): Promise<AdjustPullResult> => {
    const parsed = adjustPullSchema.safeParse(data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid adjust pull job: ${parsed.error.message}`);
    }
    const job = parsed.data;
    const token = await deps.credentials.activeToken();
    if (token === null) {
      throw new UnrecoverableError("no active Adjust credential");
    }
    await context.takeToken();
    let slices: DaySlice[];
    try {
      slices = await fetchSlices(job, token, deps);
    } catch (error) {
      throw await translate(error, deps);
    }
    const counts = await ingestSlices(job, slices, context);
    return { appToken: job.accountId, kind: job.kind, profile: job.profile, days: slices.length, ...counts };
  };
}
