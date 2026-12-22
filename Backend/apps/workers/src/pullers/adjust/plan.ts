import { addDays, reportingDay, reportingHourBucket, reportingQuarterBucket } from "./dates";

export type AdjustProfile = "mmp_hot" | "cohort_maturity" | "backfill";
export type AdjustPullKind = "cohort" | "skan" | "cohort_country";
export type AdjustOs = "android" | "ios";

export interface AdjustTrackedApp {
  appId: string;
  appToken: string;
  os: AdjustOs;
}

export interface AdjustPullData {
  platform: "adjust";
  accountId: string;
  date: string;
  fromDate: string;
  kind: AdjustPullKind;
  profile: AdjustProfile;
}

export interface PlannedPull {
  jobId: string;
  data: AdjustPullData;
}

export interface CohortBatchApp {
  appId: string;
  appToken: string;
}

export interface CohortBatchPlan {
  batch: "cohort_maturity";
  batchDate: string;
  installDates: { from: string; to: string };
  apps: CohortBatchApp[];
  parentJobId: string;
  pulls: PlannedPull[];
}

export const DEFAULT_COHORT_MAX_WINDOW_DAYS = 60;

// Spec 7.6: MMP Hot covers T-0..T-7, Cohort Maturity covers T-8..D_max.
const MMP_HOT_DEPTH_DAYS = 7;
const MATURITY_START_DAYS = 8;

const MMP_HOT_COHORT_DAYS: readonly number[] = [0, 1, 3, 7];
const MATURITY_COHORT_DAYS: readonly number[] = [0, 1, 3, 7, 14, 30];

export const COHORT_BATCH_JOB_NAME = "batch-complete";

// Spec 7.5b: Adjust is backfilled as far back as delivery. Cohort Maturity reads up to D_max every day, so the
// by-country backfill only covers the older install days, once.
export const COUNTRY_BACKFILL_DAYS = 60;

// Adjust answers a by-country report slowly: one call over the whole window outruns the 60 second request timeout. The
// install days are split into slices of at most this many days, one job each, so a slow slice is retried on its own.
export const COUNTRY_SLICE_DAYS = 14;

export function cohortDaysOf(profile: AdjustProfile): readonly number[] {
  return profile === "mmp_hot" ? MMP_HOT_COHORT_DAYS : MATURITY_COHORT_DAYS;
}

// BullMQ rejects custom job ids that contain ":".
function idPart(value: string): string {
  return value.replaceAll(/[^A-Za-z0-9_.-]/g, "_");
}

function kindsOf(app: AdjustTrackedApp): AdjustPullKind[] {
  return app.os === "ios" ? ["cohort", "skan"] : ["cohort"];
}

// One pull per app and kind over the whole T-7..T-0 window. The job id carries the UTC+7 quarter hour, so a tick that
// runs twice in one 15 minute slot enqueues nothing new and the next slot always enqueues fresh jobs.
export function planMmpHot(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[] {
  const date = reportingDay(now);
  const fromDate = addDays(date, -MMP_HOT_DEPTH_DAYS);
  const slot = reportingQuarterBucket(now);
  return apps.flatMap((app) =>
    kindsOf(app).map((kind) => ({
      jobId: `adjust-mmp-hot-${idPart(app.appToken)}-${kind}-${slot}`,
      data: { platform: "adjust", accountId: app.appToken, date, fromDate, kind, profile: "mmp_hot" } as const,
    })),
  );
}

// The 02:00 batch: install days T-8..D_max for every app, one cohort pull per app, one batch per UTC+7 day. SKAN is not
// part of it: postbacks are keyed by postback day and mmp-hot already re-reads the last 8 days (spec 7.5b).
export function planCohortMaturity(
  apps: readonly AdjustTrackedApp[],
  now: Date,
  maxWindowDays: number = DEFAULT_COHORT_MAX_WINDOW_DAYS,
): CohortBatchPlan | null {
  if (apps.length === 0 || maxWindowDays < MATURITY_START_DAYS) {
    return null;
  }
  const batchDate = reportingDay(now);
  const installDates = { from: addDays(batchDate, -maxWindowDays), to: addDays(batchDate, -MATURITY_START_DAYS) };
  return {
    batch: "cohort_maturity",
    batchDate,
    installDates,
    apps: apps.map((app) => ({ appId: app.appId, appToken: app.appToken })),
    parentJobId: `adjust-cohort-batch-${batchDate}`,
    pulls: apps.map((app) => ({
      jobId: `adjust-cohort-maturity-${idPart(app.appToken)}-${batchDate}`,
      data: {
        platform: "adjust",
        accountId: app.appToken,
        date: installDates.to,
        fromDate: installDates.from,
        kind: "cohort",
        profile: "cohort_maturity",
      } as const,
    })),
  };
}

function countryPull(
  app: AdjustTrackedApp,
  jobId: string,
  range: { from: string; to: string },
  profile: AdjustProfile,
): PlannedPull {
  return {
    jobId,
    data: {
      platform: "adjust",
      accountId: app.appToken,
      date: range.to,
      fromDate: range.from,
      kind: "cohort_country",
      profile,
    },
  };
}

// The range cut into slices of at most `sliceDays` days, newest first: the recent install days are the ones the reports
// read, so they land first. The slice id is its first day, so the same range always gives the same job ids.
export function sliceRange(range: { from: string; to: string }, sliceDays: number = COUNTRY_SLICE_DAYS) {
  const slices: { from: string; to: string }[] = [];
  let to = range.to;
  while (to >= range.from) {
    const from = addDays(to, -(sliceDays - 1));
    slices.push({ from: from < range.from ? range.from : from, to });
    to = addDays(to, -sliceDays);
  }
  return slices;
}

function countryPulls(
  app: AdjustTrackedApp,
  jobIdPrefix: string,
  range: { from: string; to: string },
  profile: AdjustProfile,
): PlannedPull[] {
  return sliceRange(range).map((slice) => countryPull(app, `${jobIdPrefix}-${slice.from}`, slice, profile));
}

// The Cohort by country over T-7..T-0, once per UTC+7 hour: a lighter cadence than the 15 minute pulls, because the
// country breakdown multiplies the rows Adjust returns. The hour in the job id keeps the quarter hour ticks from
// enqueueing it more than once.
export function planMmpHotCountry(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[] {
  const date = reportingDay(now);
  const range = { from: addDays(date, -MMP_HOT_DEPTH_DAYS), to: date };
  const hour = reportingHourBucket(now);
  return apps.map((app) =>
    countryPull(app, `adjust-mmp-hot-${idPart(app.appToken)}-cohort_country-${hour}`, range, "mmp_hot"),
  );
}

// The Cohort by country over T-8..D_max, once per UTC+7 day next to the 02:00 batch. Not a child of the batch: the
// Evaluation it triggers reads no country row, so a slow country pull must not hold it back.
export function planCohortMaturityCountry(
  apps: readonly AdjustTrackedApp[],
  now: Date,
  maxWindowDays: number = DEFAULT_COHORT_MAX_WINDOW_DAYS,
): PlannedPull[] {
  if (maxWindowDays < MATURITY_START_DAYS) {
    return [];
  }
  const batchDate = reportingDay(now);
  const range = { from: addDays(batchDate, -maxWindowDays), to: addDays(batchDate, -MATURITY_START_DAYS) };
  return apps.flatMap((app) =>
    countryPulls(
      app,
      `adjust-cohort-maturity-${idPart(app.appToken)}-cohort_country-${batchDate}`,
      range,
      "cohort_maturity",
    ),
  );
}

// The install days older than D_max up to COUNTRY_BACKFILL_DAYS: Finalized Cohorts that Cohort Maturity never reads.
export function countryBackfillRange(
  now: Date,
  maxWindowDays: number = DEFAULT_COHORT_MAX_WINDOW_DAYS,
): { from: string; to: string } | null {
  if (maxWindowDays >= COUNTRY_BACKFILL_DAYS) {
    return null;
  }
  const today = reportingDay(now);
  return { from: addDays(today, -COUNTRY_BACKFILL_DAYS), to: addDays(today, -(maxWindowDays + 1)) };
}

// The by-country backfill pulls, in slices, for each app that has none of those days yet, keyed by day so a failed one
// is tried again the next day and a finished one is never asked for again.
export function planCountryBackfill(
  apps: readonly AdjustTrackedApp[],
  range: { from: string; to: string },
  now: Date,
): PlannedPull[] {
  const day = reportingDay(now);
  return apps.flatMap((app) =>
    countryPulls(app, `adjust-country-backfill-${idPart(app.appToken)}-${day}`, range, "backfill"),
  );
}
