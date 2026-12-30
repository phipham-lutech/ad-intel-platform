import {
  GoogleAdsClient,
  GoogleTokenProvider,
  GraphApiClient,
  SecretCipher,
  type FetchLike,
} from "@adintel/platform-clients";
import { z } from "zod";

import { readGoogleAccess } from "../pullers/google/credential";
import { PgGoogleStore, sqlClientOf as googleSqlOf } from "../pullers/google/pg-store";
import { projectQuotaGroup } from "../pullers/google/quota";
import { localDateWindow, ZoneClock } from "../pullers/google/reporting-window";
import { searchAll } from "../pullers/google/search";
import { classifyFailure } from "../pullers/meta/failure";
import { HOURLY_BREAKDOWN } from "../pullers/meta/fields";
import { accountPath } from "../pullers/meta/graph-path";
import { SqlAccountDirectory, SqlCredentialSource } from "../pullers/meta/sql-ports";
import { PgTiktokStore, sqlClientOf as tiktokSqlOf } from "../pullers/tiktok/pg-store";
import { createReader } from "../pullers/tiktok/reader";
import { DELIVERY_REPORT_PATH, dimensionOf, metricOf } from "../pullers/tiktok/report";
import { localDatesCovering, parseStatTime } from "../pullers/tiktok/time";
import { asCredential } from "../runtime/credential-requests";
import { RateLimitedError, blockAfterRefusal } from "../runtime/pull-processor";
import { TODAY_BUCKET_RESERVE_RATIO } from "../runtime/queue-registry";

import type { PlatformHour } from "./compare";
import type { QuotaUse, TokenBucketLimiter } from "../runtime/token-bucket";
import type { TrackedAccount } from "../scheduler/types";
import type { Pool } from "pg";

// The hours the platform reports for a whole Ad Account, for every local date that a Reporting Date covers.
export type ReadPlatform = (account: TrackedAccount, date: string) => Promise<PlatformHour[]>;

const MAX_TOKEN_WAIT_MS = 15_000;
const GOOGLE_TIMEOUT_MS = 60_000;
const TIKTOK_PAGE_SIZE = "1000";
const MICROS = 1_000_000;

const count = z.coerce.number().default(0);

const metaPage = z.object({
  data: z.array(
    z.looseObject({
      date_start: z.string(),
      [HOURLY_BREAKDOWN]: z.string().regex(/^\d{2}:/),
      spend: count,
      impressions: count,
      clicks: count,
    }),
  ),
  paging: z.looseObject({ next: z.string().optional() }).optional(),
});

const tiktokPage = z.looseObject({
  list: z.array(z.record(z.string(), z.unknown())).default([]),
  page_info: z.looseObject({ total_page: z.coerce.number().optional() }).optional(),
});

const googleRow = z.object({
  segments: z.object({ date: z.string(), hour: z.coerce.number().int().min(0).max(23).default(0) }),
  metrics: z.object({ costMicros: count, impressions: count, clicks: count }).prefault({}),
});

type TakeToken = (quota?: QuotaUse) => Promise<void>;
type Reader = (externalId: string, date: string, takeToken: TakeToken) => Promise<PlatformHour[]>;

export class UnreadableAccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableAccountError";
  }
}

export function metaHours(body: unknown, zone: ZoneClock): PlatformHour[] {
  const page = metaPage.parse(body);
  if (page.paging?.next !== undefined) {
    throw new Error("the account report of Meta has more than one page");
  }
  return page.data.map((row) => ({
    localDate: row.date_start,
    startsMs: zone.instantsOf(row.date_start, Number(row[HOURLY_BREAKDOWN].slice(0, 2))),
    spend: row.spend,
    impressions: row.impressions,
    clicks: row.clicks,
  }));
}

export function tiktokHours(data: unknown, zone: ZoneClock): PlatformHour[] {
  const page = tiktokPage.parse(data);
  if ((page.page_info?.total_page ?? 1) > 1) {
    throw new Error("the account report of TikTok has more than one page");
  }
  return page.list.map((row) => {
    const label = dimensionOf(row, "stat_time_hour");
    const stamp = parseStatTime(label);
    if (stamp === null) {
      throw new Error(`TikTok returned an hour that cannot be read: ${label}`);
    }
    const value = (name: string): number => count.parse(metricOf(row, name));
    return {
      localDate: stamp.date,
      startsMs: zone.instantsOf(stamp.date, stamp.hour),
      spend: value("spend"),
      impressions: value("impressions"),
      clicks: value("clicks"),
    };
  });
}

export function googleHours(rows: readonly unknown[], zone: ZoneClock): PlatformHour[] {
  return rows.map((raw) => {
    const { segments, metrics } = googleRow.parse(raw);
    return {
      localDate: segments.date,
      startsMs: zone.instantsOf(segments.date, segments.hour),
      spend: metrics.costMicros / MICROS,
      impressions: metrics.impressions,
      clicks: metrics.clicks,
    };
  });
}

export interface PlatformReaderOptions {
  pool: Pool;
  encryptionKey: string;
  limiter: Pick<TokenBucketLimiter, "consume" | "block" | "blockGroup" | "holdBackground">;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

function metaReader(options: PlatformReaderOptions, cipher: SecretCipher): Reader {
  const graph = new GraphApiClient(options.fetch === undefined ? {} : { fetch: options.fetch });
  const accounts = new SqlAccountDirectory(options.pool);
  const credentials = new SqlCredentialSource(options.pool, (stored) => cipher.decrypt(stored));
  return async (externalId, date, takeToken) => {
    const account = await accounts.find(externalId);
    const access = account?.credentialId == null ? null : await credentials.load(account.credentialId);
    if (account?.credentialId == null || access?.status !== "active") {
      throw new UnreadableAccountError("no usable credential");
    }
    const zone = new ZoneClock(account.timezone);
    const { from, to } = localDateWindow(date, zone);
    await takeToken();
    try {
      const body = await asCredential(account.credentialId, () =>
        graph.get<unknown>(
          `${accountPath(externalId)}/insights`,
          {
            fields: "spend,impressions,clicks",
            level: "account",
            time_increment: "1",
            time_range: JSON.stringify({ since: from, until: to }),
            breakdowns: HOURLY_BREAKDOWN,
            limit: "5000",
          },
          access.credential,
        ),
      );
      return metaHours(body, zone);
    } catch (error) {
      const failure = classifyFailure(error);
      throw failure.action === "rate_limit" ? failure.error : error;
    }
  };
}

function tiktokReader(options: PlatformReaderOptions, cipher: SecretCipher): Reader {
  const store = new PgTiktokStore(tiktokSqlOf(options.pool), cipher);
  return async (externalId, date, takeToken) => {
    const account = await store.find(externalId);
    if (account?.credential?.status !== "active") {
      throw new UnreadableAccountError("no usable credential");
    }
    const credentialId = account.credential.id;
    const zone = new ZoneClock(account.timezone);
    const read = createReader(options.fetch === undefined ? {} : { fetch: options.fetch }, account.accessToken, () =>
      takeToken(),
    );
    const localToday = zone.localDate((options.now ?? Date.now)());
    const hours: PlatformHour[] = [];
    // TikTok gives hours for one day per call. A local date that has not begun has nothing to read.
    for (const localDate of localDatesCovering(account.timezone, date).filter((day) => day <= localToday)) {
      const report = {
        advertiser_id: externalId,
        service_type: "AUCTION",
        report_type: "BASIC",
        data_level: "AUCTION_ADVERTISER",
        dimensions: JSON.stringify(["stat_time_hour"]),
        metrics: JSON.stringify(["spend", "impressions", "clicks"]),
        start_date: localDate,
        end_date: localDate,
        page_size: TIKTOK_PAGE_SIZE,
      };
      const data = await asCredential(credentialId, () => read(DELIVERY_REPORT_PATH, report));
      hours.push(...tiktokHours(data, zone));
    }
    return hours;
  };
}

function googleReader(options: PlatformReaderOptions, cipher: SecretCipher): Reader {
  const store = new PgGoogleStore(googleSqlOf(options.pool));
  const send: FetchLike = options.fetch ?? fetch;
  const tokens = new GoogleTokenProvider(send);
  return async (externalId, date, takeToken) => {
    const account = await store.findAccount(externalId);
    if (account?.credential?.status !== "active") {
      throw new UnreadableAccountError("no usable credential");
    }
    const access = readGoogleAccess(account.credential, cipher);
    const client = new GoogleAdsClient({
      tokens,
      fetch: send,
      ...(access.developerToken === null ? {} : { developerToken: access.developerToken }),
    });
    const zone = new ZoneClock(account.timezone);
    const window = localDateWindow(date, zone);
    // A day total is kept under its local date, which the window of a Reporting Date always holds or touches.
    const from = window.from < date ? window.from : date;
    const to = window.to > date ? window.to : date;
    const target = {
      client,
      credentialId: account.credential.id,
      key: access.key,
      customerId: externalId,
      loginCustomerId: access.loginCustomerId,
    };
    const query =
      "SELECT segments.date, segments.hour, metrics.cost_micros, metrics.impressions, metrics.clicks FROM customer " +
      `WHERE segments.date BETWEEN '${from}' AND '${to}'`;
    const quotaGroup = projectQuotaGroup(access.key.clientEmail);
    const hooks = {
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
      takeToken: (operations: number) => takeToken({ group: quotaGroup, operations }),
      now: options.now ?? Date.now,
    };
    const found = await asCredential(target.credentialId, () => searchAll(target, query, hooks));
    return googleHours(found.rows, zone);
  };
}

const sleepFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Reads through the same token bucket per Ad Account as the pulls, and leaves the tokens kept for delivery-today. It
// waits a little for a token and then gives up: the next check comes soon, and the pulls matter more.
export function createPlatformReader(options: PlatformReaderOptions): ReadPlatform {
  const cipher = new SecretCipher(options.encryptionKey);
  const sleep = options.sleep ?? sleepFor;
  const readers: Readonly<Record<string, Reader>> = {
    meta: metaReader(options, cipher),
    tiktok: tiktokReader(options, cipher),
    google: googleReader(options, cipher),
  };
  return async (account, date) => {
    const { platform, externalId } = account;
    const reader = Object.hasOwn(readers, platform) ? readers[platform] : undefined;
    if (reader === undefined) {
      throw new UnreadableAccountError(`no account report for platform ${platform}`);
    }
    const takeToken: TakeToken = async (quota) => {
      let waited = 0;
      for (;;) {
        const result = await options.limiter.consume(platform, externalId, 1, {
          reserveRatio: TODAY_BUCKET_RESERVE_RATIO,
          background: true,
          ...(quota === undefined ? {} : { quota }),
        });
        if (result.allowed) return;
        if (result.reason === "reserved") {
          throw new RateLimitedError(result.retryAfterMs, "reserve");
        }
        waited += result.retryAfterMs;
        if (result.reason === "blocked" || waited > MAX_TOKEN_WAIT_MS) {
          throw new RateLimitedError(result.retryAfterMs, "bucket");
        }
        await sleep(result.retryAfterMs);
      }
    };
    try {
      return await reader(externalId, date, takeToken);
    } catch (error) {
      if (error instanceof RateLimitedError && error.origin === "platform") {
        await blockAfterRefusal(options.limiter, platform, externalId, error);
      }
      throw error;
    }
  };
}
