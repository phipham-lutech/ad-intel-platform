import { zstdDecompressSync } from "node:zlib";

import { UnrecoverableError, type Job } from "bullmq";

import { createTiktokPullHandler, type TiktokPullResult } from "./puller";
import {
  CAMPAIGN_REPORT,
  fakeTiktok,
  fixture,
  httpStatus,
  paged,
  success,
  tiktokError,
  type FakeRoute,
} from "./testing/fake-tiktok";
import { MemoryAccounts, MemoryCredentials, MemoryWatermarks } from "./testing/memory-ports";
import { IngestRaw } from "../../runtime/contract";
import { IngestPipeline, type IngestInput } from "../../runtime/ingest-pipeline";
import { RateLimitedError, type PullContext, type PullJobData } from "../../runtime/pull-processor";
import { RawStore } from "../../runtime/raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "../../runtime/testing/memory-stores";

import type { CredentialStatus, TiktokAccount } from "./ports";

const ADVERTISER = "9900000111001";
const CREDENTIAL = "cred-1";
const NOW = new Date("2026-12-13T05:30:00Z");

interface Harness {
  run(queue: string, data: Partial<PullJobData>, overrides?: { signal?: AbortSignal }): Promise<TiktokPullResult>;
  log: string[];
  objects: MemoryObjectStore;
  messages: IngestRaw[];
  watermarks: MemoryWatermarks;
  credentials: MemoryCredentials;
  calls: ReturnType<typeof fakeTiktok>["calls"];
  tokens: () => number;
  ingested: IngestInput[];
}

function harness(
  routes: Record<string, FakeRoute>,
  options: {
    status?: CredentialStatus | null;
    timezone?: string;
    maxRowsPerPayload?: number;
    maxStructureBytes?: number;
    tracked?: boolean;
  } = {},
): Harness {
  const log: string[] = [];
  const traced = Object.fromEntries(
    Object.entries(routes).map(([path, route]): [string, FakeRoute] => [
      path,
      (call) => {
        log.push(`fetch:${path}`);
        return route(call);
      },
    ]),
  );
  const { fetch, calls } = fakeTiktok(traced);
  const account: TiktokAccount = {
    timezone: options.timezone ?? "Asia/Ho_Chi_Minh",
    accessToken: "demo_access_token",
    credential: options.status === null ? null : { id: CREDENTIAL, status: options.status ?? "active" },
  };
  const accounts = new MemoryAccounts(options.tracked === false ? new Map() : new Map([[ADVERTISER, account]]));
  const credentials = new MemoryCredentials(log);
  const watermarks = new MemoryWatermarks(log);
  const objects = new MemoryObjectStore();
  const messages: IngestRaw[] = [];
  const ingested: IngestInput[] = [];
  const pipeline = new IngestPipeline(
    new RawStore(objects, new MemoryDigestIndex()),
    {
      publish: (message) => {
        messages.push(message);
        log.push("publish");
        return Promise.resolve(`${String(messages.length)}-0`);
      },
    },
    () => NOW,
  );
  let tokens = 0;
  const handler = createTiktokPullHandler({
    fetch,
    accounts,
    credentials,
    watermarks,
    clock: () => NOW,
    retrySleep: () => Promise.resolve(),
    ...(options.maxRowsPerPayload === undefined ? {} : { maxRowsPerPayload: options.maxRowsPerPayload }),
    ...(options.maxStructureBytes === undefined ? {} : { maxStructureBytes: options.maxStructureBytes }),
  });
  return {
    log,
    objects,
    messages,
    watermarks,
    credentials,
    calls,
    ingested,
    tokens: () => tokens,
    run: (queue, data, overrides = {}) => {
      const context: PullContext = {
        job: { queueName: queue, id: "job-1" } as unknown as Job,
        signal: overrides.signal ?? new AbortController().signal,
        takeToken: () => {
          tokens += 1;
          return Promise.resolve();
        },
        ingest: (input) => {
          ingested.push(input);
          return pipeline.ingest(input);
        },
      };
      return handler(
        { platform: "tiktok", accountId: ADVERTISER, date: "2026-12-12", kind: "delivery", ...data },
        context,
      );
    },
  };
}

const reportPages = paged([
  fixture("report-page-1.json"),
  fixture("report-page-2.json"),
  fixture("report-page-3.json"),
]);

const structureRoutes: Record<string, FakeRoute> = {
  "campaign/get/": (call) => ({
    body: fixture(call.query.get("page") === "1" ? "campaigns-page-1.json" : "campaigns-page-2.json"),
  }),
  "adgroup/get/": () => ({ body: fixture("adgroups-page-1.json") }),
  "ad/get/": () => ({ body: fixture("ads-page-1.json") }),
  "smart_plus/campaign/get/": () => ({ body: fixture("empty-page.json") }),
  "smart_plus/adgroup/get/": () => ({ body: fixture("empty-page.json") }),
  "smart_plus/ad/get/": () => ({ body: fixture("empty-page.json") }),
  "file/video/ad/info/": () => ({ body: fixture("videos-info.json") }),
  "file/image/ad/info/": () => ({ body: fixture("images-info.json") }),
};

function storedPayload(objects: MemoryObjectStore, key: string): { data: { list: unknown[] } } {
  const object = objects.objects.get(key);
  if (!object) {
    throw new Error(`no object ${key}`);
  }
  return JSON.parse(zstdDecompressSync(object.body).toString("utf8")) as { data: { list: unknown[] } };
}

describe("TikTok delivery pull", () => {
  it("stores the raw payload on R2 and publishes an ingest.raw message that follows the contract", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    const result = await h.run("delivery-stabilize", {});
    expect(result).toMatchObject({ status: "ingested", published: 1, unchanged: 0, rows: 5 });
    expect(h.messages).toHaveLength(1);
    const message = IngestRaw.parse(h.messages[0]);
    expect(message).toMatchObject({
      schema_version: 1,
      source: "tiktok",
      account_id: ADVERTISER,
      kind: "delivery",
      reporting_date: "2026-12-12",
      hours: Array.from({ length: 24 }, (_, hour) => hour),
      hourly_unavailable: false,
      fx_provisional: false,
      fetched_at: NOW.toISOString(),
    });
    expect(message.r2_key).toBe(`raw/tiktok/2026-12-12/${ADVERTISER}_${message.sha256}.json.zst`);
    expect(h.objects.puts).toBe(1);
    expect(storedPayload(h.objects, message.r2_key).data.list).toHaveLength(5);
  });

  it("walks every page of a multi page report", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    await h.run("delivery-stabilize", {});
    expect(h.calls.map((call) => call.query.get("page"))).toEqual(["1", "2", "3", "1"]);
    expect(h.tokens()).toBe(4);
  });

  it("ingests nothing when the campaign level report cannot be read", async () => {
    const h = harness({ "report/integrated/get/": reportPages, [CAMPAIGN_REPORT]: () => httpStatus(503) });
    await expect(h.run("delivery-stabilize", {})).rejects.toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    expect(h.messages).toHaveLength(0);
  });

  it("records pending watermarks for the covered hours before it reads anything", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    await h.run("delivery-stabilize", {});
    expect(h.log[0]).toBe("pending:delivery:2026-12-12");
    expect(h.log.indexOf("pending:delivery:2026-12-12")).toBeLessThan(h.log.indexOf("fetch:report/integrated/get/"));
    expect(h.watermarks.pending).toEqual([
      {
        source: "tiktok",
        accountId: ADVERTISER,
        reportingDate: "2026-12-12",
        kind: "delivery",
        hours: Array.from({ length: 24 }, (_, hour) => hour),
        hourlyUnavailable: false,
      },
    ]);
  });

  it("holds back the hours that have not completed on the hot tier", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    await h.run("delivery-hot", { date: "2026-12-13" });
    expect(h.watermarks.pending[0]?.hours).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(h.messages[0]?.hours).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("does not publish a payload it already published", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    await h.run("delivery-stabilize", {});
    const second = await h.run("delivery-stabilize", {});
    expect(second).toMatchObject({ status: "ingested", published: 0, unchanged: 1 });
    expect(h.messages).toHaveLength(1);
    expect(h.objects.puts).toBe(1);
  });

  it("splits a very large day into several messages that each follow the contract", async () => {
    const h = harness({ "report/integrated/get/": reportPages }, { maxRowsPerPayload: 2 });
    const result = await h.run("delivery-stabilize", {});
    expect(result).toMatchObject({ status: "ingested", published: 3 });
    const hours = h.messages.flatMap((message) => message.hours).sort((left, right) => left - right);
    expect(hours).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    expect(h.messages.every((message) => IngestRaw.safeParse(message).success)).toBe(true);
  });

  it("marks backfill days older than the hourly retention as daily with hour 0", async () => {
    const dayRow = {
      dimensions: { ad_id: "9900000113001", stat_time_day: "2026-09-01 00:00:00" },
      metrics: { campaign_id: "9900000112001", spend: "9", impressions: "100", clicks: "5", currency: "VND" },
    };
    const h = harness({
      "report/integrated/get/": () => success({ list: [dayRow], page_info: { page: 1, total_page: 1 } }),
    });
    const result = await h.run("backfill", { date: "2026-09-01" });
    expect(result).toMatchObject({ status: "ingested", published: 1 });
    expect(h.messages[0]).toMatchObject({ hours: [], hourly_unavailable: true, reporting_date: "2026-09-01" });
    expect(h.watermarks.pending[0]).toMatchObject({ hours: [0], hourlyUnavailable: true });
    expect(JSON.parse(h.calls[0]?.query.get("dimensions") ?? "null")).toEqual(["ad_id", "stat_time_day"]);
  });

  it("keeps backfill days inside the hourly retention hourly", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    await h.run("backfill", { date: "2026-12-01" });
    expect(h.messages[0]?.hourly_unavailable).toBe(false);
  });

  it("skips a date that has no completed hour yet", async () => {
    const h = harness({ "report/integrated/get/": reportPages });
    const result = await h.run("delivery-hot", { date: "2026-12-14" });
    expect(result).toEqual({ status: "skipped", reason: "nothing-to-pull" });
    expect(h.calls).toHaveLength(0);
    expect(h.watermarks.pending).toEqual([]);
  });
});

describe("TikTok structure pull", () => {
  it("publishes one structure message with campaigns, ads and the media thumbnails", async () => {
    const h = harness(structureRoutes);
    const result = await h.run("structure-sync", { kind: "structure" });
    expect(result).toMatchObject({ status: "ingested", published: 1, unchanged: 0 });
    const message = IngestRaw.parse(h.messages[0]);
    expect(message).toMatchObject({
      source: "tiktok",
      account_id: ADVERTISER,
      kind: "structure",
      reporting_date: "2026-12-12",
      hours: [],
      hourly_unavailable: false,
    });
    const stored = JSON.parse(
      zstdDecompressSync(h.objects.objects.get(message.r2_key)?.body ?? new Uint8Array()).toString("utf8"),
    ) as Record<string, { length: number }>;
    expect([stored.campaigns?.length, stored.ads?.length, stored.videos?.length]).toEqual([3, 3, 2]);
  });

  it("records a pending structure watermark first", async () => {
    const h = harness(structureRoutes);
    await h.run("structure-sync", { kind: "structure" });
    expect(h.log[0]).toBe("pending:structure:2026-12-12");
    expect(h.watermarks.pending[0]).toMatchObject({ kind: "structure", hours: [0], hourlyUnavailable: false });
  });

  it("splits a structure larger than the payload cap into parts by section", async () => {
    const h = harness(structureRoutes, { maxStructureBytes: 600 });
    const result = await h.run("structure-sync", { kind: "structure" });
    const parts = h.ingested.map((input) => input.part);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts).toEqual(expect.arrayContaining(["campaigns-1", "ads-1", "videos-1"]));
    expect(result).toMatchObject({ status: "ingested", published: parts.length, unchanged: 0 });
    const ads = h.ingested
      .filter((input) => input.part?.startsWith("ads-") === true)
      .flatMap((input) => (JSON.parse(String(input.payload)) as { ads: unknown[] }).ads);
    expect(ads).toHaveLength(3);
  });

  it("finishes in one attempt when a single request fails half way", async () => {
    let failed = false;
    const h = harness({
      ...structureRoutes,
      "file/video/ad/info/": (call) => {
        if (!failed) {
          failed = true;
          return tiktokError(50000, "System error");
        }
        return structureRoutes["file/video/ad/info/"]?.(call) ?? success({ list: [] });
      },
    });
    const result = await h.run("structure-sync", { kind: "structure" });
    expect(result).toMatchObject({ status: "ingested", published: 1 });
    expect(h.calls.filter((call) => call.path === "file/video/ad/info/")).toHaveLength(2);
    expect(h.calls.filter((call) => call.path === "ad/get/")).toHaveLength(1);
  });

  it("does not publish an unchanged structure twice", async () => {
    const h = harness(structureRoutes);
    await h.run("structure-sync", { kind: "structure" });
    const second = await h.run("structure-sync", { kind: "structure" });
    expect(second).toMatchObject({ status: "ingested", published: 0, unchanged: 1 });
    expect(h.messages).toHaveLength(1);
  });
});

describe("TikTok pull failures", () => {
  it.each([
    ["a revoked token", tiktokError(40105, "Access token is incorrect or has been revoked.")],
    ["an empty token", tiktokError(40104, "The access_token is empty.")],
  ])("flags the credential and stops the job on %s", async (_name, reply) => {
    const h = harness({
      "report/integrated/get/": (call) => (call.query.get("page") === "1" ? reportPages(call) : reply),
    });
    const result = await h.run("delivery-stabilize", {});
    expect(result).toEqual({ status: "stopped", reason: "credential-rejected" });
    expect(h.credentials.errors).toHaveLength(1);
    expect(h.credentials.errors[0]).toMatchObject({ credentialId: CREDENTIAL, reason: "TIKTOK_TOKEN_REJECTED" });
    expect(h.messages).toHaveLength(0);
    expect(h.objects.puts).toBe(0);
    expect(h.watermarks.pending).toHaveLength(1);
  });

  it("flags the credential when the structure pull is rejected", async () => {
    const h = harness({ ...structureRoutes, "ad/get/": () => tiktokError(40105, "Access token is incorrect") });
    const result = await h.run("structure-sync", { kind: "structure" });
    expect(result).toEqual({ status: "stopped", reason: "credential-rejected" });
    expect(h.credentials.errors).toHaveLength(1);
    expect(h.messages).toHaveLength(0);
  });

  it("runs nothing for an account whose credential is already flagged", async () => {
    const h = harness({ "report/integrated/get/": reportPages }, { status: "error" });
    expect(await h.run("delivery-stabilize", {})).toEqual({ status: "skipped", reason: "credential-inactive" });
    expect(h.calls).toHaveLength(0);
    expect(h.watermarks.pending).toEqual([]);
    expect(h.credentials.errors).toEqual([]);
  });

  it("runs nothing for a disabled credential", async () => {
    const h = harness({ "report/integrated/get/": reportPages }, { status: "disabled" });
    expect(await h.run("delivery-stabilize", {})).toEqual({ status: "skipped", reason: "credential-inactive" });
  });

  it("runs nothing for an account without a credential", async () => {
    const h = harness({ "report/integrated/get/": reportPages }, { status: null });
    expect(await h.run("delivery-stabilize", {})).toEqual({ status: "skipped", reason: "credential-inactive" });
    expect(h.calls).toHaveLength(0);
  });

  it("skips an account that is not tracked", async () => {
    const h = harness({ "report/integrated/get/": reportPages }, { tracked: false });
    expect(await h.run("delivery-stabilize", {})).toEqual({ status: "skipped", reason: "account-not-tracked" });
    expect(h.calls).toHaveLength(0);
  });

  it("delays the job on a rate limit without flagging the credential", async () => {
    const h = harness({ "report/integrated/get/": () => httpStatus(429, { "Retry-After": "20" }) });
    const error = await h.run("delivery-stabilize", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ retryAfterMs: 20_000, origin: "platform" });
    expect(h.credentials.errors).toEqual([]);
    expect(h.messages).toHaveLength(0);
  });

  it("lets a TikTok outage fail the job so BullMQ retries it", async () => {
    const h = harness({ "report/integrated/get/": () => httpStatus(503) });
    await expect(h.run("delivery-stabilize", {})).rejects.toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    expect(h.credentials.errors).toEqual([]);
    expect(h.messages).toHaveLength(0);
  });

  it("stops reading when the job is aborted", async () => {
    const controller = new AbortController();
    const h = harness({
      "report/integrated/get/": (call) => {
        controller.abort(new Error("lock lost"));
        return reportPages(call);
      },
    });
    await expect(h.run("delivery-stabilize", {}, { signal: controller.signal })).rejects.toThrow("lock lost");
    expect(h.calls).toHaveLength(1);
    expect(h.messages).toHaveLength(0);
  });
});

describe("TikTok job validation", () => {
  const h = (): Harness => harness({ "report/integrated/get/": reportPages });

  it.each([
    ["delivery-hot", "structure"],
    ["structure-sync", "delivery"],
    ["fx-daily", "delivery"],
    ["delivery-hot", "cohort"],
  ])("refuses kind %s on queue %s as unrecoverable", async (queue, kind) => {
    await expect(h().run(queue, { kind })).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("refuses an impossible reporting date as unrecoverable", async () => {
    await expect(h().run("delivery-hot", { date: "2026-02-31" })).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("refuses an account with an unknown timezone as unrecoverable", async () => {
    const bad = harness({ "report/integrated/get/": reportPages }, { timezone: "Mars/Olympus" });
    await expect(bad.run("delivery-hot", {})).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

describe("TikTok by-country pull", () => {
  const countryReport: FakeRoute = () =>
    success({
      list: [
        {
          dimensions: { campaign_id: "77", stat_time_day: "2026-12-12 00:00:00", country_code: "KR" },
          metrics: { spend: "1.50", impressions: "10", clicks: "1", currency: "USD" },
        },
      ],
      page_info: { page: 1, total_page: 1 },
    });

  it("marks the by-country Watermark pending, then publishes the day in one message", async () => {
    const h = harness({ [CAMPAIGN_REPORT]: countryReport });
    const result = await h.run("delivery-hot", { kind: "delivery_country" });
    expect(result).toMatchObject({ status: "ingested", kind: "delivery_country", published: 1, rows: 1 });
    expect(h.log[0]).toBe("pending:delivery_country:2026-12-12");
    expect(h.watermarks.pending).toMatchObject([{ hours: [0], hourlyUnavailable: false }]);
    expect(h.messages).toHaveLength(1);
    expect(IngestRaw.parse(h.messages[0])).toMatchObject({
      source: "tiktok",
      kind: "delivery_country",
      reporting_date: "2026-12-12",
      hours: [],
      hourly_unavailable: false,
    });
  });

  it("does not pull a day that has not started on the clock of the advertiser", async () => {
    const h = harness({ [CAMPAIGN_REPORT]: countryReport }, { timezone: "America/Los_Angeles" });
    const result = await h.run("delivery-hot", { kind: "delivery_country", date: "2026-12-13" });
    expect(result).toEqual({ status: "skipped", reason: "nothing-to-pull" });
    expect(h.calls).toHaveLength(0);
    expect(h.watermarks.pending).toEqual([]);
  });
});
