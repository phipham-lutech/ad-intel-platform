import {
  GoogleAdsClient,
  GooglePlatformError,
  GoogleTokenProvider,
  silentLogger,
  type ClientLogger,
  type FetchLike,
} from "@adintel/platform-clients";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";

import { CountryNames, countryPayload, selectCountryRows } from "./country";
import { readGoogleAccess, type GoogleAccess, type SecretReader } from "./credential";
import {
  DEFAULT_HOURLY_RETENTION_DAYS,
  deliveryPayloads,
  lookbackTierOf,
  planDelivery,
  rowsByDate,
  selectDeliveryRows,
  type DeliveryPlan,
} from "./delivery";
import { GoogleCredentialError, GoogleRequestError } from "./errors";
import { countryConstantsQuery, countryDeliveryQuery, dailyDeliveryQuery } from "./gaql";
import { confirmRefusal } from "./key-check";
import { projectQuotaGroup } from "./quota";
import { ZoneClock, daysBetween, shiftDate } from "./reporting-window";
import { searchAll, type GoogleSearchTarget, type SearchHooks } from "./search";
import { structurePayloads, structureQueries } from "./structure";
import { GOOGLE_PLATFORM } from "./types";
import { RateLimitedError } from "../../runtime";
import { asCredential } from "../../runtime/credential-requests";

import type { GoogleAccountRecord, GoogleAccountStore, GooglePullResult, PullKind, WatermarkWriter } from "./types";
import type { IngestResult, PullContext, PullHandler } from "../../runtime";

// data-core refuses a payload larger than INGEST_MAX_PAYLOAD_MB (64 by default) once decompressed; stay well below it.
export const DEFAULT_MAX_PAYLOAD_BYTES = 32 * 1024 * 1024;

interface OutcomeSummary {
  status: "published" | "unchanged";
  payloads: number;
  published: number;
}

function summarize(outcomes: readonly IngestResult[]): OutcomeSummary {
  const published = outcomes.filter((outcome) => outcome.status === "published").length;
  return { status: published > 0 ? "published" : "unchanged", payloads: outcomes.length, published };
}

const KEY_FAILURES = new Set<string>(["GOOGLE_KEY_INVALID", "GOOGLE_KEY_REJECTED"]);

const jobExtrasSchema = z.looseObject({
  kind: z.enum(["delivery", "delivery_country", "structure"]),
  hours: z.array(z.number().int().min(0).max(23)).min(1).max(24).optional(),
  dateFrom: z.iso.date().optional(),
});

const MAX_DAYS_PER_JOB = 31;

// The days of a job, newest first: `date` alone, or every day from `dateFrom` to it.
function datesOf(date: string, dateFrom: string | undefined): string[] {
  const back = dateFrom === undefined ? 0 : daysBetween(dateFrom, date);
  if (back < 0 || back >= MAX_DAYS_PER_JOB) {
    throw new UnrecoverableError(`invalid google pull job: ${String(dateFrom)} to ${date} is not a range of days`);
  }
  return Array.from({ length: back + 1 }, (_, age) => shiftDate(date, -age));
}

export interface GooglePullerDeps {
  accounts: GoogleAccountStore;
  watermarks: WatermarkWriter;
  secrets: SecretReader;
  fetch?: FetchLike;
  logger?: ClientLogger;
  tokens?: GoogleTokenProvider;
  now?: () => number;
  hourlyRetentionDays?: number;
  maxPayloadBytes?: number;
}

interface PullScope {
  data: { accountId: string; date: string };
  dates: string[];
  context: PullContext;
  account: GoogleAccountRecord;
  zone: ZoneClock;
  target: GoogleSearchTarget;
  hooks: SearchHooks;
  nowMs: number;
}

function zoneOf(account: GoogleAccountRecord): ZoneClock {
  try {
    return new ZoneClock(account.timezone);
  } catch {
    throw new UnrecoverableError(`ad account ${account.externalId} has an unknown time zone ${account.timezone}`);
  }
}

export function createGooglePullHandler(deps: GooglePullerDeps): PullHandler<GooglePullResult> {
  const fetchImpl = deps.fetch ?? fetch;
  const logger = deps.logger ?? silentLogger;
  const tokens = deps.tokens ?? new GoogleTokenProvider(fetchImpl, logger);
  const now = deps.now ?? Date.now;
  const retentionDays = deps.hourlyRetentionDays ?? DEFAULT_HOURLY_RETENTION_DAYS;
  const maxPayloadBytes = deps.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;

  const countryNames = new CountryNames();

  async function isFxProvisional(account: GoogleAccountRecord, date: string): Promise<boolean> {
    return account.currency !== "USD" && !(await deps.accounts.hasOfficialFxRate(account.currency, date));
  }

  // Reads the days of the job with one query where they are day totals, and ingests each day on its own.
  async function pullDelivery(scope: PullScope, requestedHours: readonly number[] | null): Promise<GooglePullResult> {
    const { data, account, context, zone, target, hooks, nowMs } = scope;
    const days: { date: string; plan: DeliveryPlan; fxProvisional: boolean }[] = [];
    for (const date of scope.dates) {
      const plan = planDelivery({
        reportingDate: date,
        zone,
        nowMs,
        requestedHours,
        hourlyRetentionDays: retentionDays,
      });
      if (plan !== null) {
        days.push({ date, plan, fxProvisional: await isFxProvisional(account, date) });
      }
    }
    const [newest] = days;
    if (newest === undefined) {
      return { status: "skipped", reason: "nothing_to_pull" };
    }
    for (const { date, plan, fxProvisional } of days) {
      await deps.watermarks.markPending({
        adAccountId: account.adAccountId,
        reportingDate: date,
        hours: plan.hours,
        kind: "delivery",
        fxProvisional,
        hourlyUnavailable: plan.hourlyUnavailable,
      });
    }
    let pages = 0;
    const read = async (query: string): Promise<unknown[]> => {
      const found = await searchAll(target, query, hooks);
      pages += found.pages;
      return found.rows;
    };
    const daily = days.filter(({ plan }) => plan.granularity === "daily").map(({ date }) => date);
    const [last, first] = [daily[0], daily.at(-1)];
    const together =
      last === undefined || first === undefined || first === last
        ? new Map<string, unknown[]>()
        : rowsByDate(await read(dailyDeliveryQuery(last, first)), daily);
    const outcomes: IngestResult[] = [];
    let rowCount = 0;
    for (const { date, plan, fxProvisional } of days) {
      const rows = selectDeliveryRows(together.get(date) ?? (await read(plan.query)), plan, date, zone);
      rowCount += rows.length;
      for (const part of deliveryPayloads({ rows, plan, reportingDate: date, zone, maxPayloadBytes })) {
        outcomes.push(
          await context.ingest({
            source: GOOGLE_PLATFORM,
            accountId: data.accountId,
            kind: "delivery",
            reportingDate: date,
            hours: plan.granularity === "daily" ? [] : part.hours,
            hourlyUnavailable: plan.hourlyUnavailable,
            fxProvisional,
            payload: part.payload,
            ...(part.part === undefined ? {} : { part: part.part }),
          }),
        );
      }
    }
    return {
      ...summarize(outcomes),
      kind: "delivery",
      tier: newest.plan.tier,
      hours: newest.plan.hours,
      granularity: newest.plan.granularity,
      rows: rowCount,
      pages,
    };
  }

  // Each day by country at the campaign level, in one payload: data-core drops the stored rows a payload leaves out.
  async function pullCountry(scope: PullScope): Promise<GooglePullResult> {
    const { data, account, context, zone, target, hooks, nowMs } = scope;
    const tier = lookbackTierOf(data.date, nowMs);
    // West of UTC+7 the Reporting Date starts before the Ad Account's own day does, and Google has nothing for it yet.
    const dates = scope.dates.filter((date) => date <= zone.localDate(nowMs));
    const [last, first] = [dates[0], dates.at(-1)];
    if (tier === null || last === undefined || first === undefined) {
      return { status: "skipped", reason: "nothing_to_pull" };
    }
    const fxProvisional = new Map<string, boolean>();
    for (const date of dates) {
      const provisional = await isFxProvisional(account, date);
      fxProvisional.set(date, provisional);
      await deps.watermarks.markPending({
        adAccountId: account.adAccountId,
        reportingDate: date,
        hours: [0],
        kind: "delivery_country",
        fxProvisional: provisional,
        hourlyUnavailable: false,
      });
    }
    const found = await searchAll(target, countryDeliveryQuery(last, first), hooks);
    const days = [...rowsByDate(found.rows, dates)].map(([date, rows]) => ({ date, ...selectCountryRows(rows, date) }));
    let { pages } = found;
    const criterionIds = [...new Set(days.flatMap((day) => day.criterionIds))].sort();
    const countries = await countryNames.of(criterionIds, async (unknown) => {
      const constants = await searchAll(target, countryConstantsQuery(unknown), hooks);
      pages += constants.pages;
      return constants.rows;
    });
    const outcomes: IngestResult[] = [];
    for (const { date, rows, criterionIds: named } of days) {
      const ofDay = Object.fromEntries(Object.entries(countries).filter(([id]) => named.includes(id)));
      outcomes.push(
        await context.ingest({
          source: GOOGLE_PLATFORM,
          accountId: data.accountId,
          kind: "delivery_country",
          reportingDate: date,
          hours: [],
          hourlyUnavailable: false,
          fxProvisional: fxProvisional.get(date) ?? false,
          payload: countryPayload(rows, ofDay, date, zone),
        }),
      );
    }
    return {
      ...summarize(outcomes),
      kind: "delivery_country",
      tier,
      hours: [0],
      granularity: "daily",
      rows: days.reduce((total, day) => total + day.rows.length, 0),
      pages,
    };
  }

  async function pullStructure(scope: PullScope): Promise<GooglePullResult> {
    const { data, account, context, target, hooks } = scope;
    await deps.watermarks.markPending({
      adAccountId: account.adAccountId,
      reportingDate: data.date,
      hours: [0],
      kind: "structure",
      fxProvisional: false,
      hourlyUnavailable: false,
    });
    const queries = structureQueries();
    const campaigns = await searchAll(target, queries.campaigns, hooks);
    const ads = await searchAll(target, queries.ads, hooks);
    const adAssets = await searchAll(target, queries.adAssets, hooks);
    const parts = structurePayloads({
      campaigns: campaigns.rows,
      ads: ads.rows,
      adAssets: adAssets.rows,
      reportingDate: data.date,
      maxPayloadBytes,
    });
    const outcomes: IngestResult[] = [];
    for (const part of parts) {
      outcomes.push(
        await context.ingest({
          source: GOOGLE_PLATFORM,
          accountId: data.accountId,
          kind: "structure",
          reportingDate: data.date,
          hours: [],
          hourlyUnavailable: false,
          fxProvisional: false,
          payload: part.payload,
          ...(part.part === undefined ? {} : { part: part.part }),
        }),
      );
    }
    return {
      ...summarize(outcomes),
      kind: "structure",
      tier: lookbackTierOf(data.date, scope.nowMs) ?? "hot",
      hours: [],
      granularity: "structure",
      rows: campaigns.rows.length + ads.rows.length + adAssets.rows.length,
      pages: campaigns.pages + ads.pages + adAssets.pages,
    };
  }

  function run(kind: PullKind, scope: PullScope, hours: readonly number[] | null): Promise<GooglePullResult> {
    if (kind === "delivery_country") {
      return pullCountry(scope);
    }
    return kind === "delivery" ? pullDelivery(scope, hours) : pullStructure(scope);
  }

  return async (data, context) => {
    const extras = jobExtrasSchema.safeParse(data);
    if (!extras.success) {
      throw new UnrecoverableError(`invalid google pull job: ${extras.error.message}`);
    }
    const account = await deps.accounts.findAccount(data.accountId);
    if (account === null) {
      throw new UnrecoverableError(`unknown google ad account ${data.accountId}`);
    }
    if (!account.isTracked) {
      return { status: "skipped", reason: "account_not_tracked" };
    }
    const credential = account.credential;
    if (credential === null) {
      throw new GoogleCredentialError("CREDENTIAL_MISSING", null);
    }
    if (credential.status !== "active") {
      throw new GoogleCredentialError(`CREDENTIAL_${credential.status.toUpperCase()}`, credential.id);
    }

    let access: GoogleAccess | null = null;
    try {
      access = readGoogleAccess(credential, deps.secrets);
      const client = new GoogleAdsClient({
        tokens,
        fetch: fetchImpl,
        logger,
        ...(access.developerToken === null ? {} : { developerToken: access.developerToken }),
      });
      const quotaGroup = projectQuotaGroup(access.key.clientEmail);
      const takeToken = (operations: number): Promise<void> => context.takeToken(1, { group: quotaGroup, operations });
      const scope: PullScope = {
        data,
        dates: datesOf(data.date, extras.data.dateFrom),
        context,
        account,
        zone: zoneOf(account),
        nowMs: now(),
        target: {
          client,
          credentialId: credential.id,
          key: access.key,
          customerId: account.externalId,
          loginCustomerId: access.loginCustomerId,
        },
        hooks: { signal: context.signal, takeToken, now },
      };
      return await asCredential(credential.id, async () => {
        try {
          return await run(extras.data.kind, scope, extras.data.hours ?? null);
        } catch (error) {
          throw await confirmRefusal(error, scope.target);
        }
      });
    } catch (error) {
      if (error instanceof RateLimitedError && error.origin === "platform") {
        logger.warn(`google refused ad account ${account.externalId} (credential ${credential.id}): ${error.message}`);
      }
      if (error instanceof GooglePlatformError && error.reason === "GOOGLE_RESPONSE_TOO_LARGE") {
        throw new GoogleRequestError("response_too_large", null);
      }
      const code = credentialFailureCode(error);
      if (code === null) {
        throw error;
      }
      await deps.accounts.markCredentialError(credential.id, code);
      if (access !== null) {
        tokens.invalidate(credential.id, access.key);
      }
      throw error instanceof GoogleCredentialError ? error : new GoogleCredentialError(code, credential.id);
    }
  };
}

function credentialFailureCode(error: unknown): string | null {
  if (error instanceof GoogleCredentialError) {
    return error.code;
  }
  if (error instanceof GooglePlatformError && KEY_FAILURES.has(error.reason)) {
    return error.reason;
  }
  return null;
}
