import { type ClientLogger, type GraphGetter, silentLogger } from "@adintel/platform-clients";
import { UnrecoverableError } from "bullmq";

import { classifyFailure } from "./failure";
import { fetchDeliveryCountryPayload, fetchDeliveryPayload } from "./insights";
import {
  STRUCTURE_PARAMS,
  TIER_PARAMS,
  metaJobDataSchema,
  planDelivery,
  resolveTier,
  type MetaJobData,
  type MetaPullKind,
} from "./job-data";
import { CredentialUnreadableError } from "./ports";
import { startedReportingHours, validTimeZone } from "./reporting-time";
import { MAX_UNLISTED_CAMPAIGNS, fetchStructurePayload } from "./structure";
import { asCredential } from "../../runtime/credential-requests";

import type {
  FxRateLookup,
  MetaAccountDirectory,
  MetaAdAccount,
  MetaCredentialLookup,
  MetaCredentialSource,
  UnlistedCampaignSource,
  WatermarkStore,
} from "./ports";
import type { IngestResult } from "../../runtime/ingest-pipeline";
import type { PullContext, PullHandler, PullJobData } from "../../runtime/pull-processor";
import type { MetaCredential } from "@adintel/platform-clients";

export interface MetaPullDeps {
  graph: GraphGetter;
  accounts: MetaAccountDirectory;
  credentials: MetaCredentialSource;
  watermarks: WatermarkStore;
  fx: FxRateLookup;
  unlisted?: UnlistedCampaignSource;
  now?: () => Date;
  logger?: ClientLogger;
}

type ActiveCredential = Extract<MetaCredentialLookup, { status: "active" }> & { credentialId: string };

export type SkipReason = "untracked" | "not_started" | "no_credential" | "credential_unusable";

export type MetaPullOutcome =
  | { status: "ingested"; kind: MetaPullKind; reportingDate: string; rows: number; ingest: IngestResult }
  | { status: "skipped"; reason: SkipReason };

interface Pull {
  kind: MetaPullKind;
  reportingDate: string;
  hours: number[];
  hourlyUnavailable: boolean;
  fetch(graph: GraphGetter, credential: MetaCredential): Promise<{ rows: number; payload: unknown }>;
}

function parseJob(data: PullJobData): MetaJobData {
  const parsed = metaJobDataSchema.safeParse(data);
  if (!parsed.success) {
    throw new UnrecoverableError(`not a meta delivery or structure job: ${parsed.error.message}`);
  }
  return parsed.data;
}

function planPull(job: MetaJobData, account: MetaAdAccount, now: Date, deps: MetaPullDeps): Pull | null {
  if (startedReportingHours(job.date, now).length === 0) {
    return null;
  }
  if (job.kind === "structure") {
    return {
      kind: "structure",
      reportingDate: job.date,
      hours: [],
      hourlyUnavailable: false,
      fetch: async (graph, credential) => {
        const unlistedCampaigns = (await deps.unlisted?.find(account.id, MAX_UNLISTED_CAMPAIGNS)) ?? [];
        const result = await fetchStructurePayload(graph, {
          accountId: account.externalId,
          params: STRUCTURE_PARAMS,
          credential,
          unlistedCampaigns,
          ...(deps.logger === undefined ? {} : { logger: deps.logger }),
        });
        const { campaigns, adsets, ads } = result.counts;
        return { rows: campaigns + adsets + ads, payload: result.payload };
      },
    };
  }
  if (job.kind === "delivery_country") {
    const params = TIER_PARAMS[resolveTier(job.tier, job.date, now)];
    return {
      kind: "delivery_country",
      reportingDate: job.date,
      hours: [],
      hourlyUnavailable: false,
      fetch: async (graph, credential) => {
        const input = { accountId: account.externalId, date: job.date, params, credential };
        const result = await fetchDeliveryCountryPayload(graph, input);
        return { rows: result.rowCount, payload: result.payload };
      },
    };
  }
  const plan = planDelivery({ date: job.date, timezone: account.timezone, granularity: job.granularity, now });
  if (plan === null) {
    return null;
  }
  const params = TIER_PARAMS[resolveTier(job.tier, job.date, now)];
  return {
    kind: "delivery",
    reportingDate: job.date,
    hours: plan.hours,
    hourlyUnavailable: !plan.hourly,
    fetch: async (graph, credential) => {
      const result = await fetchDeliveryPayload(graph, { accountId: account.externalId, plan, params, credential });
      return { rows: result.rowCount, payload: result.payload };
    },
  };
}

export function createMetaPullHandler(deps: MetaPullDeps): PullHandler<MetaPullOutcome> {
  const now = deps.now ?? ((): Date => new Date());
  const logger = deps.logger ?? silentLogger;

  async function loadCredential(account: MetaAdAccount): Promise<ActiveCredential | SkipReason> {
    if (account.credentialId === null) {
      return "no_credential";
    }
    try {
      const lookup = await deps.credentials.load(account.credentialId);
      return lookup.status === "active" ? { ...lookup, credentialId: account.credentialId } : "credential_unusable";
    } catch (error) {
      if (error instanceof CredentialUnreadableError) {
        // Only a new secret helps, so the credential is stopped and Settings shows why, instead of every pull failing.
        await deps.credentials.markUnreadable(account.credentialId, now(), error.message);
        logger.warn(`meta credential ${account.credentialId} marked as failed: ${error.message}`);
        throw new UnrecoverableError(`the credential of ${account.externalId} cannot be read: ${error.message}`);
      }
      throw error;
    }
  }

  return async (data: PullJobData, context: PullContext): Promise<MetaPullOutcome> => {
    const job = parseJob(data);
    const account = await deps.accounts.find(job.accountId);
    if (account === null) {
      throw new UnrecoverableError(`unknown meta Ad Account ${job.accountId}`);
    }
    if (!account.isTracked) {
      return { status: "skipped", reason: "untracked" };
    }
    if (!validTimeZone(account.timezone)) {
      throw new UnrecoverableError(`Ad Account ${account.externalId} has an unknown time zone ${account.timezone}`);
    }
    const pull = planPull(job, account, now(), deps);
    if (pull === null) {
      return { status: "skipped", reason: "not_started" };
    }

    await deps.watermarks.markPending({
      adAccountId: account.id,
      reportingDate: pull.reportingDate,
      hours: pull.hours.length === 0 ? [0] : pull.hours,
      kind: pull.kind,
      hourlyUnavailable: pull.hourlyUnavailable,
    });

    const loaded = await loadCredential(account);
    if (typeof loaded === "string") {
      return { status: "skipped", reason: loaded };
    }

    const limited: GraphGetter = {
      get: async (path, params, used) => {
        await context.takeToken();
        return deps.graph.get(path, params, used);
      },
    };

    let fetched: { rows: number; payload: unknown };
    try {
      fetched = await asCredential(loaded.credentialId, () => pull.fetch(limited, loaded.credential));
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.action === "credential" && account.credentialId !== null) {
        await deps.credentials.markFailed(account.credentialId, {
          at: now(),
          secretEnc: loaded.secretEnc,
          ...failure.rejection,
        });
        logger.warn(`meta credential ${account.credentialId} marked as failed, stopping ${account.externalId}`);
        throw new UnrecoverableError(
          `Meta rejected the credential of ${account.externalId}: ${failure.rejection.message}`,
        );
      }
      if (failure.action === "rate_limit" || failure.action === "stop") {
        throw failure.error;
      }
      throw error;
    }

    const ingest = await context.ingest({
      ...coverPart(pull.hours),
      source: "meta",
      accountId: account.externalId,
      kind: pull.kind,
      reportingDate: pull.reportingDate,
      hours: pull.hours,
      hourlyUnavailable: pull.hourlyUnavailable,
      fxProvisional: pull.kind !== "structure" && (await isProvisional(deps.fx, account, pull.reportingDate)),
      payload: JSON.stringify(fetched.payload),
      fetchedAt: now(),
    });
    return { status: "ingested", kind: pull.kind, reportingDate: pull.reportingDate, rows: fetched.rows, ingest };
  };
}

// The raw dedup works on the bytes per (account, date, kind, part), and the rows Meta returns do not change when an
// hour only starts (a quiet account, or one whose budget has run out). Keying the digest on the hours a pull covers
// makes a pull that covers more hours publish again, so data-core can close the watermarks of the new hours.
function coverPart(hours: readonly number[]): { part?: string } {
  return hours.length === 0 ? {} : { part: `hours-${hours.join(".")}` };
}

async function isProvisional(fx: FxRateLookup, account: MetaAdAccount, date: string): Promise<boolean> {
  return account.currency !== "USD" && !(await fx.hasOfficialRate(account.currency, date));
}
