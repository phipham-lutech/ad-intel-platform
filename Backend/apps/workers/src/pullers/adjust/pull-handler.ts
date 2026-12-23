import { createHash } from "node:crypto";

import { AdjustClient, AdjustPlatformError, type FetchLike } from "@adintel/platform-clients";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";

import { BodyCapture } from "./body-capture";
import { isIsoDay } from "./dates";
import { cohortDaysOf, daysIn, type AdjustProfile, type AdjustPullKind } from "./plan";
import { sliceReport, type DaySlice, type SliceRowKey } from "./slice";
import { RateLimitedError, type PullContext, type PullHandler, type PullJobData } from "../../runtime";

import type { AdjustCredentialStore, AdjustRefusedApps, AdjustVisibleApps } from "./ports";
import type { IngestRawKind } from "../../runtime/contract";

const DEFAULT_RATE_LIMIT_RETRY_MS = 60_000;

const day = z.string().refine(isIsoDay);

const adjustPullSchema = z
  .object({
    platform: z.literal("adjust"),
    accountId: z.string().min(1),
    // Absent on jobs queued before app groups: those read `accountId` alone, which was then the app token.
    accountIds: z.array(z.string().min(1)).min(1).optional(),
    date: day,
    fromDate: day,
    kind: z.enum(["cohort", "skan", "cohort_country"]),
    profile: z.enum(["mmp_hot", "cohort_maturity", "backfill"]),
  })
  .refine((job) => job.fromDate <= job.date, { error: "fromDate is after date" });

type AdjustPullJob = z.output<typeof adjustPullSchema>;

export interface AdjustPullResult {
  // The apps whose rows were read and ingested; batch-complete.ts reports these as refreshed.
  appTokens: string[];
  // The apps of the group Adjust refused on their own in this run: skipped, not retried, and remembered as refused.
  rejected: string[];
  // The apps left out without a call because Adjust refused them within the memory window (REFUSED_APP_TTL_SECONDS).
  skippedRefused: string[];
  // The apps the API token cannot see (filters_data does not list them): left out before the call, or missing from a
  // fresh list after a group call returned no rows for them. Adjust drops such an app from a group call silently, and
  // its empty days would read as days without installs, so none are published.
  notVisible: string[];
  // The Adjust calls this run made: 1 for a group read whole, more when a refused group was split.
  calls: number;
  kind: AdjustPullKind;
  profile: AdjustProfile;
  days: number;
  published: number;
  unchanged: number;
}

export interface AdjustPullHandlerDeps {
  credentials: AdjustCredentialStore;
  // Without it every app of the job is asked for on every run, even one Adjust refused minutes ago.
  refusedApps?: AdjustRefusedApps;
  // Without it every app of the job is called, and an app the API token cannot see gets empty payloads from a group.
  visibleApps?: AdjustVisibleApps;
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
    case "ADJUST_FORBIDDEN":
      await deps.credentials.markRejected(error.reason);
      return new UnrecoverableError(error.message);
    case "ADJUST_REQUEST_REJECTED":
      return new UnrecoverableError(error.message);
    default:
      return error;
  }
}

interface FetchedSlices {
  slices: DaySlice[];
  // The asked apps that had at least one row in the whole range.
  withRows: Set<string>;
}

async function fetchSlices(
  job: AdjustPullJob,
  tokens: readonly string[],
  token: string,
  deps: AdjustPullHandlerDeps,
): Promise<FetchedSlices> {
  const capture = new BodyCapture(deps.fetch ?? fetch);
  const client = new AdjustClient({ fetch: capture.fetch });
  const query = { appTokens: tokens, fromDay: job.fromDate, toDay: job.date };
  let keys: SliceRowKey[];
  if (job.kind === "cohort") {
    const rows = await client.fetchReport(token, {
      ...query,
      cohortDays: cohortDaysOf(job.profile),
      includeCreative: deps.includeCreative === true,
    });
    keys = rows.map((row) => ({
      appToken: row.app_token,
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
      appToken: row.app_token,
      day: row.day,
      sortKey: [row.os_name, row.campaign_id_network, row.country_code ?? ""].join("|"),
    }));
  } else {
    // UNVERIFIED(SPK-002): the day of a SKAN row is taken as the postback day, as the fixture ios-skan-late-48h assumes
    const rows = await client.fetchSkan(token, query);
    keys = rows.map((row) => ({ appToken: row.app_token, day: row.day, sortKey: row.campaign_id_network }));
  }
  if (capture.body === null) {
    throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: "không giữ được body" });
  }
  const slices = sliceReport(capture.body, keys, { appTokens: tokens, from: job.fromDate, to: job.date });
  return { slices, withRows: new Set(keys.map((key) => key.appToken)) };
}

const REJECTIONS = new Set([
  "ADJUST_REQUEST_REJECTED",
  "ADJUST_TOKEN_REJECTED",
  "ADJUST_FORBIDDEN",
  "ADJUST_APP_REFUSED",
]);

// The refusals of a single-app call that are about the app, not the credential. A 403 is one only once the same API
// token has listed its apps in this run: the token is accepted and can read, so what it is forbidden is that app.
function appRefusalsOf(listed: boolean): ReadonlySet<string> {
  return new Set(listed ? ["ADJUST_APP_REFUSED", "ADJUST_FORBIDDEN"] : ["ADJUST_APP_REFUSED"]);
}

function isRejection(error: unknown): error is AdjustPlatformError {
  return error instanceof AdjustPlatformError && REJECTIONS.has(error.reason);
}

// A group of this size or smaller that Adjust refuses is not halved again: halving 2 apps gives the same calls as
// asking each alone, so each is asked alone and the recursion ends.
const MIN_SPLIT_APPS = 2;

interface GroupFetch {
  slices: DaySlice[];
  rejected: string[];
  calls: number;
  // The apps a successful call of more than one app returned no row for. Adjust answers that way both for an app
  // without data and for an app the API token can no longer read; a call of one app refuses the second instead.
  emptyInGroup: string[];
  // The last refusal that could be the credential's fault. An app refusal names the app, so it never lands here.
  lastRejection: AdjustPlatformError | null;
}

interface GroupCall {
  job: AdjustPullJob;
  token: string;
  deps: AdjustPullHandlerDeps;
  context: PullContext;
  appRefusals: ReadonlySet<string>;
}

// Halves run one after the other, never side by side, so a split group never asks faster than the rate limit allows.
// Only a refusal splits: a 429, a 5xx or a network failure would only be repeated by more calls, so it is thrown.
async function fetchSplitting(call: GroupCall, tokens: readonly string[], into: GroupFetch): Promise<void> {
  await call.context.takeToken();
  into.calls += 1;
  try {
    const { slices, withRows } = await fetchSlices(call.job, tokens, call.token, call.deps);
    into.slices.push(...slices);
    if (tokens.length > 1) {
      into.emptyInGroup.push(...tokens.filter((appToken) => !withRows.has(appToken)));
    }
    return;
  } catch (error) {
    if (!isRejection(error)) {
      throw error;
    }
    if (tokens.length === 1) {
      into.rejected.push(...tokens);
      if (!call.appRefusals.has(error.reason)) {
        into.lastRejection = error;
      }
      return;
    }
  }
  const middle = Math.ceil(tokens.length / 2);
  const parts =
    tokens.length <= MIN_SPLIT_APPS
      ? tokens.map((appToken) => [appToken])
      : [tokens.slice(0, middle), tokens.slice(middle)];
  for (const part of parts) {
    await fetchSplitting(call, part, into);
  }
}

// A group call fails as a whole when Adjust refuses one of its apps. The group is then halved, and every half that is
// refused again is halved in turn, so one app the API token cannot read costs about 2·log2(N) more calls instead of N,
// and never holds back the rest. The credential is marked rejected only if Adjust refuses every app, and at least one
// of them for a reason that may be the credential's. Every call takes its own rate limit token.
async function fetchGroup(call: GroupCall, tokens: readonly string[]): Promise<GroupFetch> {
  const fetched: GroupFetch = { slices: [], rejected: [], calls: 0, emptyInGroup: [], lastRejection: null };
  await fetchSplitting(call, tokens, fetched);
  if (fetched.rejected.length === tokens.length && fetched.lastRejection !== null) {
    throw fetched.lastRejection;
  }
  return fetched;
}

// The list a group was checked against may be up to VISIBLE_APPS_TTL_SECONDS old, so an app revoked since then is
// still asked for and comes back with no rows, like an app without data. Before their empty days are published, the
// apps a group call returned nothing for are checked against a list at most VISIBLE_APPS_MIN_AGE_SECONDS old; the
// ones it no longer holds are dropped. A failed listing throws, as before the call: zeros that may be wrong are worse
// than a retry.
async function droppedSinceListed(
  fetched: GroupFetch,
  credentialKey: string,
  token: string,
  deps: AdjustPullHandlerDeps,
): Promise<string[]> {
  if (deps.visibleApps === undefined || fetched.emptyInGroup.length === 0) {
    return [];
  }
  let recent: Set<string>;
  try {
    recent = await deps.visibleApps.fresh(credentialKey, token);
  } catch (error) {
    throw await translate(error, deps);
  }
  return fetched.emptyInGroup.filter((appToken) => !recent.has(appToken));
}

async function ingestSlices(job: AdjustPullJob, slices: readonly DaySlice[], context: PullContext) {
  let published = 0;
  let unchanged = 0;
  for (const slice of slices) {
    for (const kind of ingestKindsOf(job)) {
      const result = await context.ingest({
        source: "adjust",
        accountId: slice.appToken,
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

// One pull is one group of apps over one date range. The Adjust app token is the account of every Raw Payload; the
// job's `accountId` is only the group id the lock and the rate limit bucket key on. The group and range are read with a
// single Report Service call and stored as one Raw Payload per app and day; the data-core consumer writes the facts.
// Names the Adjust API token in the refused-app memory without storing the token itself. A replaced credential gets a
// new key, so the apps the old token could not read are tried again at once.
export function credentialKeyOf(apiToken: string): string {
  return createHash("sha256").update(apiToken).digest("hex").slice(0, 16);
}

// Writing the watermarks is the consumer's job after it stored the rows.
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
    const tokens = job.accountIds ?? [job.accountId];
    const credentialKey = credentialKeyOf(token);
    const remembered = (await deps.refusedApps?.refused(credentialKey, tokens)) ?? new Set<string>();
    const skippedRefused = tokens.filter((appToken) => remembered.has(appToken));
    const unremembered = tokens.filter((appToken) => !remembered.has(appToken));
    // A failed listing throws rather than calling the group as it is: data whose visibility is unknown could again hold
    // the silent empty days of an unreadable app.
    let visible: Set<string> | null = null;
    try {
      visible = (await deps.visibleApps?.visible(credentialKey, token)) ?? null;
    } catch (error) {
      throw await translate(error, deps);
    }
    const notVisible = visible === null ? [] : unremembered.filter((appToken) => !visible.has(appToken));
    const live = visible === null ? unremembered : unremembered.filter((appToken) => visible.has(appToken));
    // The days of the range: the slices are one per app and day.
    const summary = { kind: job.kind, profile: job.profile, days: daysIn({ from: job.fromDate, to: job.date }) };
    if (live.length === 0) {
      // Nothing was asked, so nothing says the credential is at fault: it is left as it is.
      return {
        appTokens: [],
        rejected: [],
        skippedRefused,
        notVisible,
        calls: 0,
        ...summary,
        published: 0,
        unchanged: 0,
      };
    }
    let fetched: GroupFetch;
    try {
      fetched = await fetchGroup({ job, token, deps, context, appRefusals: appRefusalsOf(visible !== null) }, live);
    } catch (error) {
      throw await translate(error, deps);
    }
    const { slices, rejected, calls } = fetched;
    // When every app is refused for a reason that may be the credential's, fetchGroup has thrown and nothing is
    // remembered: that would keep the apps out after the credential is replaced. What is left names the apps.
    await deps.refusedApps?.remember(credentialKey, rejected);
    const dropped = await droppedSinceListed(fetched, credentialKey, token, deps);
    const counts = await ingestSlices(
      job,
      slices.filter((slice) => !dropped.includes(slice.appToken)),
      context,
    );
    return {
      appTokens: live.filter((appToken) => !rejected.includes(appToken) && !dropped.includes(appToken)),
      rejected,
      skippedRefused,
      notVisible: [...notVisible, ...dropped],
      calls,
      ...summary,
      ...counts,
    };
  };
}
