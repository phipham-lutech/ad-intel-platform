import { TiktokPlatformError, type FetchLike } from "@adintel/platform-clients";
import { UnrecoverableError } from "bullmq";

import { collectCountryDelivery } from "./country";
import { DEFAULT_MAX_ROWS_PER_PAYLOAD, collectDelivery, type DeliveryBatch } from "./delivery";
import { createReader } from "./reader";
import { withReadRetry, type RetrySleep } from "./retry";
import { collectStructureSnapshot } from "./structure";
import { DEFAULT_MAX_STRUCTURE_BYTES, structurePayloads } from "./structure-payloads";
import { granularityOf, planOf, type PullPlan, type TiktokKind } from "./tiers";
import {
  completedReportingHours,
  daysBetween,
  isCalendarDate,
  isKnownTimezone,
  localDateOf,
  reportingDateOf,
} from "./time";
import { asCredential } from "../../runtime/credential-requests";

import type { CredentialRegistry, TiktokAccount, TiktokAccountDirectory, TiktokRead, WatermarkStore } from "./ports";
import type { IngestInput, IngestResult } from "../../runtime/ingest-pipeline";
import type { PullContext, PullHandler, PullJobData } from "../../runtime/pull-processor";

export interface TiktokPullerDeps {
  accounts: TiktokAccountDirectory;
  credentials: CredentialRegistry;
  watermarks: WatermarkStore;
  fetch?: FetchLike;
  timeoutMs?: number;
  clock?: () => Date;
  maxRowsPerPayload?: number;
  maxStructureBytes?: number;
  warn?: (message: string) => void;
  retrySleep?: RetrySleep;
}

export type TiktokPullResult =
  | { status: "ingested"; kind: TiktokKind; published: number; unchanged: number; rows: number }
  | { status: "skipped"; reason: "account-not-tracked" | "credential-inactive" | "nothing-to-pull" }
  | { status: "stopped"; reason: "credential-rejected" };

// A reason that says the credential itself, not the request, is what TikTok refuses (spec 15).
const CREDENTIAL_REASONS: ReadonlySet<string> = new Set(["TIKTOK_TOKEN_REJECTED", "TIKTOK_APP_REJECTED"]);

function countOf(results: readonly IngestResult[], status: IngestResult["status"]): number {
  return results.filter((result) => result.status === status).length;
}

function summarize(kind: TiktokKind, results: IngestResult[], rows: number): TiktokPullResult {
  return {
    status: "ingested",
    kind,
    published: countOf(results, "published"),
    unchanged: countOf(results, "unchanged"),
    rows,
  };
}

function validate(data: PullJobData, account: TiktokAccount): void {
  if (!isCalendarDate(data.date)) {
    throw new UnrecoverableError(`${data.date} is not a calendar date`);
  }
  if (!isKnownTimezone(account.timezone)) {
    throw new UnrecoverableError(`Ad Account ${data.accountId} has an unknown timezone ${account.timezone}`);
  }
}

// Pull handler for the tiktok platform (FR-ING-01, FR-ING-02). The queue tells the Lookback Tier, the job carries the
// Ad Account and the Reporting Date. Everything is read before anything is ingested, so a failure half way leaves no
// partial payload behind; the next attempt reads again and the SHA-256 dedupe keeps repeats off the stream.
export function createTiktokPullHandler(deps: TiktokPullerDeps): PullHandler<TiktokPullResult> {
  const clock = deps.clock ?? (() => new Date());
  const maxRows = deps.maxRowsPerPayload ?? DEFAULT_MAX_ROWS_PER_PAYLOAD;

  return async (data, context) => {
    const plan = planOf(context.job.queueName, data.kind);
    if (!plan) {
      throw new UnrecoverableError(`tiktok puller cannot run ${data.kind} on queue ${context.job.queueName}`);
    }
    const account = await deps.accounts.find(data.accountId);
    if (!account) {
      return { status: "skipped", reason: "account-not-tracked" };
    }
    if (account.credential?.status !== "active") {
      return { status: "skipped", reason: "credential-inactive" };
    }
    const credentialId = account.credential.id;
    validate(data, account);

    const read = createReader(
      {
        ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
        ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
      },
      account.accessToken,
      () => {
        context.signal.throwIfAborted();
        return context.takeToken();
      },
      context.signal,
    );

    try {
      return await asCredential(credentialId, () => {
        if (plan.kind === "structure") {
          return pullStructure(deps, data, context, read);
        }
        const pull: DeliveryPull = { deps, data, context, read, plan, account, now: clock(), maxRows };
        return plan.kind === "delivery_country" ? pullCountry(pull) : pullDelivery(pull);
      });
    } catch (error) {
      if (error instanceof TiktokPlatformError && CREDENTIAL_REASONS.has(error.reason)) {
        await deps.credentials.markError(credentialId, error.reason);
        return { status: "stopped", reason: "credential-rejected" };
      }
      throw error;
    }
  };
}

async function pullStructure(
  deps: TiktokPullerDeps,
  data: PullJobData,
  context: PullContext,
  read: TiktokRead,
): Promise<TiktokPullResult> {
  await deps.watermarks.markPending({
    source: "tiktok",
    accountId: data.accountId,
    reportingDate: data.date,
    kind: "structure",
    hours: [0],
    hourlyUnavailable: false,
  });
  const retrying = withReadRetry(read, {
    signal: context.signal,
    ...(deps.warn === undefined ? {} : { warn: deps.warn }),
    ...(deps.retrySleep === undefined ? {} : { sleep: deps.retrySleep }),
  });
  const snapshot = await collectStructureSnapshot(retrying, data.accountId);
  const results: IngestResult[] = [];
  for (const part of structurePayloads(snapshot, deps.maxStructureBytes ?? DEFAULT_MAX_STRUCTURE_BYTES)) {
    results.push(
      await context.ingest({
        source: "tiktok",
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
  return summarize("structure", results, 0);
}

interface DeliveryPull {
  deps: TiktokPullerDeps;
  data: PullJobData;
  context: PullContext;
  read: TiktokRead;
  plan: PullPlan;
  account: TiktokAccount;
  now: Date;
  maxRows: number;
}

// A day-level payload names no hours (ingest-raw.v1); its watermark still sits on hour 0.
function ingestInputOf(data: PullJobData, batch: DeliveryBatch, hourlyUnavailable: boolean): IngestInput {
  return {
    source: "tiktok",
    accountId: data.accountId,
    kind: "delivery",
    reportingDate: data.date,
    hours: hourlyUnavailable ? [] : batch.hours,
    hourlyUnavailable,
    fxProvisional: false,
    payload: batch.payload,
    ...(batch.part === undefined ? {} : { part: batch.part }),
  };
}

async function pullDelivery(pull: DeliveryPull): Promise<TiktokPullResult> {
  const { deps, data, context, plan, account, now } = pull;
  const granularity = granularityOf(plan.tier, daysBetween(data.date, reportingDateOf(now)));
  const hourlyUnavailable = granularity === "daily";
  const hours = hourlyUnavailable ? [0] : completedReportingHours(data.date, now);
  if (hours.length === 0) {
    return { status: "skipped", reason: "nothing-to-pull" };
  }
  await deps.watermarks.markPending({
    source: "tiktok",
    accountId: data.accountId,
    reportingDate: data.date,
    kind: "delivery",
    hours,
    hourlyUnavailable,
  });
  const batches = await collectDelivery(pull.read, {
    advertiserId: data.accountId,
    timezone: account.timezone,
    reportingDate: data.date,
    granularity,
    hours,
    maxRowsPerPayload: pull.maxRows,
  });
  const results: IngestResult[] = [];
  for (const batch of batches) {
    results.push(await context.ingest(ingestInputOf(data, batch, hourlyUnavailable)));
  }
  return summarize(
    "delivery",
    results,
    batches.reduce((total, batch) => total + batch.rowCount, 0),
  );
}

// One row per campaign, country and Ad Account calendar day; its watermark sits on hour 0 as that of a daily pull.
async function pullCountry(pull: DeliveryPull): Promise<TiktokPullResult> {
  const { deps, data, context, account, now } = pull;
  // West of UTC+7 the Reporting Date starts before the Ad Account's own day does: TikTok has nothing for it yet, and an
  // empty answer would be stored as a finished day without Spend.
  if (data.date > localDateOf(account.timezone, now.getTime())) {
    return { status: "skipped", reason: "nothing-to-pull" };
  }
  await deps.watermarks.markPending({
    source: "tiktok",
    accountId: data.accountId,
    reportingDate: data.date,
    kind: "delivery_country",
    hours: [0],
    hourlyUnavailable: false,
  });
  const { payload, rowCount } = await collectCountryDelivery(pull.read, {
    advertiserId: data.accountId,
    timezone: account.timezone,
    reportingDate: data.date,
  });
  const result = await context.ingest({
    source: "tiktok",
    accountId: data.accountId,
    kind: "delivery_country",
    reportingDate: data.date,
    hours: [],
    hourlyUnavailable: false,
    fxProvisional: false,
    payload,
  });
  return summarize("delivery_country", [result], rowCount);
}
