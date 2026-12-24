import { createHash } from "node:crypto";

import { addDays, dateRange, reportingDay, reportingHourBucket, reportingQuarterBucket } from "./dates";
import { opensWindow } from "../../runtime/scheduled-at";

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
  // The group id (groupAccountId): what the pull lock and the rate limit bucket key on.
  accountId: string;
  // The app tokens the one Report Service call reads; the job ingests for these and only these.
  accountIds: string[];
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

// D_max: the last install day read again, as deep as the delivery tiers go (ADR 0017, item 14).
export const DEFAULT_COHORT_MAX_WINDOW_DAYS = 14;

// Spec 7.6: MMP Hot covers T-0..T-7, Cohort Maturity covers T-8..D_max.
const MMP_HOT_DEPTH_DAYS = 7;
const MATURITY_START_DAYS = 8;

const MMP_HOT_COHORT_DAYS: readonly number[] = [0, 1, 3, 7];
// Only the Cohort Ages the window reaches. Adjust answers an age a Cohort has not reached with the revenue so far, so a
// D30 last read at T-14 would stay in the reports as a final figure that is too low; not asked for, it stays Pending.
const MATURITY_COHORT_DAYS: readonly number[] = [0, 1, 3, 7, 14, 30].filter(
  (age) => age <= DEFAULT_COHORT_MAX_WINDOW_DAYS,
);

export const COHORT_BATCH_JOB_NAME = "batch-complete";

// Spec 7.5b: Adjust is backfilled as far back as delivery. Cohort Maturity reads up to D_max every day, so the
// by-country backfill only covers the older install days, once: none while D_max reaches as far.
export const COUNTRY_BACKFILL_DAYS = 14;

// Adjust answers a by-country report slowly: one call over the whole window outruns the 60 second request timeout. The
// install days are split into slices of at most this many days, one job each, so a slow slice is retried on its own.
// Measured on the busiest app: 7 days take about 8 seconds, 14 days about 28, see
// docs/research/2026-12-23-adjust-multi-app-report.md.
export const COUNTRY_SLICE_DAYS = 7;

// Apps one Report Service call may name, and the app-days it may read by kind: the response grows with apps times
// days. Sized from the calls measured in docs/research/2026-12-23-adjust-multi-app-report.md so the slowest call on the
// busiest apps stays near 20 seconds, a third of the timeout: cohort reads 50 apps for today, 11 apps for T-7..T-1 and
// 11 apps for the 7 days of Cohort Maturity; SKAN reads the 12 iOS apps over 8 days in one call; by country stays at
// 8 app-days, one app for T-7..T-0 or 8 apps for today, because 3 busy apps over 14 days took 64 seconds and 7 apps
// over 8 days ran past 90. Today by country of all 285 apps took 36 calls, median 3 seconds, on 2026-12-24.
export const MAX_APPS_PER_CALL = 50;
export const MAX_APP_DAYS: Readonly<Record<AdjustPullKind, number>> = { cohort: 80, skan: 96, cohort_country: 8 };

export function cohortDaysOf(profile: AdjustProfile): readonly number[] {
  return profile === "mmp_hot" ? MMP_HOT_COHORT_DAYS : MATURITY_COHORT_DAYS;
}

// BullMQ rejects custom job ids that contain ":".
function idPart(value: string): string {
  return value.replaceAll(/[^A-Za-z0-9_.-]/g, "_");
}

function byToken(a: { appToken: string }, b: { appToken: string }): number {
  return a.appToken < b.appToken ? -1 : a.appToken > b.appToken ? 1 : 0;
}

// The apps cut into groups that one call can read over `days` days. Sorted by token first, so the same apps always form
// the same groups and a repeated tick gives the same job ids.
export function groupApps<T extends { appToken: string }>(
  apps: readonly T[],
  kind: AdjustPullKind,
  days: number,
): T[][] {
  const size = Math.max(1, Math.min(MAX_APPS_PER_CALL, Math.floor(MAX_APP_DAYS[kind] / Math.max(1, days))));
  const sorted = [...apps].sort(byToken);
  const groups: T[][] = [];
  for (let start = 0; start < sorted.length; start += size) {
    groups.push(sorted.slice(start, start + size));
  }
  return groups;
}

// One app keeps its token as the account, so locks, buckets and job ids of a single app look as they did before. A
// group gets an id from its sorted tokens: stable across ticks and free of the ":" BullMQ rejects in job ids.
export function groupAccountId(tokens: readonly string[]): string {
  const [only] = tokens;
  if (tokens.length === 1 && only !== undefined) {
    return only;
  }
  const digest = createHash("sha256")
    .update([...tokens].sort().join(","))
    .digest("hex");
  return `apps-${digest.slice(0, 16)}`;
}

export function daysIn(range: { from: string; to: string }): number {
  return dateRange(range.from, range.to).length;
}

export function groupPull(
  group: readonly { appToken: string }[],
  kind: AdjustPullKind,
  range: { from: string; to: string },
  profile: AdjustProfile,
  jobIdOf: (groupId: string) => string,
): PlannedPull {
  const accountIds = group.map((app) => app.appToken);
  const accountId = groupAccountId(accountIds);
  return {
    jobId: jobIdOf(idPart(accountId)),
    data: { platform: "adjust", accountId, accountIds, date: range.to, fromDate: range.from, kind, profile },
  };
}

function groupPulls(
  apps: readonly AdjustTrackedApp[],
  kind: AdjustPullKind,
  range: { from: string; to: string },
  profile: AdjustProfile,
  jobIdOf: (groupId: string) => string,
): PlannedPull[] {
  return groupApps(apps, kind, daysIn(range)).map((group) => groupPull(group, kind, range, profile, jobIdOf));
}

const QUARTER_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

// mmp-today: the D0 of today's installs moves all day, so today is read every 15 minutes, in total and then by country.
// Today by country is one day only: that lets one call read several apps, where T-7..T-0 takes a call per app. D1/D3/D7
// of the last week grow by the day, so the total of T-7..T-1 is read on the first tick of each hour, in calls of its
// own after today's: a call that also reads the older days is slow, and today has to land before the API is read at
// :05. The first tick is judged by `scheduledAt`, the slot the tick was due for, so one that starts late keeps it
// (UTC+7 is a whole number of hours from UTC, so a UTC hour is a local one). The day and the job id follow `now`; the
// id carries the UTC+7 quarter hour, so a tick that runs twice in one slot enqueues nothing new, and names the older
// days apart, because the same apps can form a group in both reads.
export function planMmpToday(apps: readonly AdjustTrackedApp[], now: Date, scheduledAt: Date = now): PlannedPull[] {
  const date = reportingDay(now);
  const today = { from: date, to: date };
  const slot = reportingQuarterBucket(now);
  const pullsOf = (kind: AdjustPullKind, days: { from: string; to: string }, label: string): PlannedPull[] =>
    groupPulls(apps, kind, days, "mmp_hot", (groupId) => `adjust-mmp-today-${groupId}-${label}-${slot}`);
  const pulls = [...pullsOf("cohort", today, "cohort"), ...pullsOf("cohort_country", today, "cohort_country")];
  if (!opensWindow(scheduledAt.getTime(), now.getTime(), HOUR_MS, QUARTER_MS)) {
    return pulls;
  }
  const older = { from: addDays(date, -MMP_HOT_DEPTH_DAYS), to: addDays(date, -1) };
  return [...pulls, ...pullsOf("cohort", older, "cohort-older")];
}

// mmp-hot, once an hour: SKAN postbacks land 24 to 72 hours late, so an hourly read loses nothing, and the cohort by
// country multiplies the rows Adjust returns. Both cover T-7..T-0 and carry the UTC+7 hour in their job id.
export function planMmpHot(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[] {
  const date = reportingDay(now);
  const range = { from: addDays(date, -MMP_HOT_DEPTH_DAYS), to: date };
  const hour = reportingHourBucket(now);
  const skan = groupPulls(
    apps.filter((app) => app.os === "ios"),
    "skan",
    range,
    "mmp_hot",
    (groupId) => `adjust-mmp-hot-${groupId}-skan-${hour}`,
  );
  return [...skan, ...planMmpHotCountry(apps, now)];
}

// The 02:00 batch: install days T-8..D_max for every app, one cohort pull per app group, one batch per UTC+7 day. The
// batch still lists every app: the completion job reports the apps whose group pull read them. SKAN is not part of it:
// postbacks are keyed by postback day and mmp-hot already re-reads the last 8 days every hour (spec 7.5b).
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
    pulls: groupPulls(
      apps,
      "cohort",
      installDates,
      "cohort_maturity",
      (groupId) => `adjust-cohort-maturity-${groupId}-${batchDate}`,
    ),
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

// Each slice of the range read for every app group; `jobIdOf` gets the group id and the first day of the slice.
function countryPulls(
  apps: readonly AdjustTrackedApp[],
  range: { from: string; to: string },
  profile: AdjustProfile,
  jobIdOf: (groupId: string, sliceFrom: string) => string,
): PlannedPull[] {
  return sliceRange(range).flatMap((slice) =>
    groupPulls(apps, "cohort_country", slice, profile, (groupId) => jobIdOf(groupId, slice.from)),
  );
}

// The Cohort by country over T-7..T-0, once per UTC+7 hour: a lighter cadence than the 15 minute pulls of mmp-today,
// because the country breakdown multiplies the rows Adjust returns over 8 days. The hour in the job id keeps a tick
// that runs twice in one hour from enqueueing it more than once.
export function planMmpHotCountry(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[] {
  const date = reportingDay(now);
  const range = { from: addDays(date, -MMP_HOT_DEPTH_DAYS), to: date };
  const hour = reportingHourBucket(now);
  return groupPulls(
    apps,
    "cohort_country",
    range,
    "mmp_hot",
    (groupId) => `adjust-mmp-hot-${groupId}-cohort_country-${hour}`,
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
  return countryPulls(
    apps,
    range,
    "cohort_maturity",
    (groupId, sliceFrom) => `adjust-cohort-maturity-${groupId}-cohort_country-${batchDate}-${sliceFrom}`,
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
  return countryPulls(
    apps,
    range,
    "backfill",
    (groupId, sliceFrom) => `adjust-country-backfill-${groupId}-${day}-${sliceFrom}`,
  );
}
