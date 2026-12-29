import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import { GraphApiError } from "@adintel/platform-clients";
import { UnrecoverableError, type Job } from "bullmq";

import { createMetaPullHandler, type MetaPullDeps, type MetaPullOutcome } from "./handler";
import { TIER_PARAMS } from "./job-data";
import {
  CredentialUnreadableError,
  type MetaAdAccount,
  type MetaCredentialLookup,
  type PendingWatermark,
} from "./ports";
import { MAX_UNLISTED_CAMPAIGNS } from "./structure";
import {
  CREDENTIAL,
  chunk,
  fakeGraph,
  goldenInsights,
  graphClient,
  type EdgeReply,
  type Row,
} from "./testing/fake-graph";
import {
  MemoryAccountDirectory,
  MemoryCredentialSource,
  MemoryFxLookup,
  MemoryWatermarkStore,
} from "./testing/memory-ports";
import { IngestRaw } from "../../runtime/contract";
import { IngestPipeline } from "../../runtime/ingest-pipeline";
import { RateLimitedError, type PullContext } from "../../runtime/pull-processor";
import { RawStore } from "../../runtime/raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "../../runtime/testing/memory-stores";

const NOW = new Date("2026-12-13T05:00:00.000Z");
const ACCOUNT = "act_9900000011001";
const ACCOUNT_UUID = "00000000-0000-4000-8000-000000000011";

const account: MetaAdAccount = {
  id: ACCOUNT_UUID,
  externalId: ACCOUNT,
  currency: "VND",
  timezone: "Asia/Ho_Chi_Minh",
  isTracked: true,
  credentialId: "cred-1",
};

const otherAccount: MetaAdAccount = {
  ...account,
  id: "00000000-0000-4000-8000-000000000012",
  externalId: "act_9900000011002",
  credentialId: "cred-2",
};

function job(overrides: Record<string, unknown> = {}): never {
  return { platform: "meta", accountId: ACCOUNT, date: "2026-12-12", kind: "delivery", ...overrides } as never;
}

interface SetupOptions {
  edges?: Record<string, EdgeReply>;
  accounts?: MetaAdAccount[];
  credentials?: Map<string, MetaCredentialLookup>;
  officialRates?: string[];
  deps?: Partial<MetaPullDeps>;
}

function setup(options: SetupOptions = {}) {
  const events: string[] = [];
  const graph = fakeGraph(options.edges ?? { insights: chunk(goldenInsights().data, 2) }, () => events.push("fetch"));
  const objects = new MemoryObjectStore();
  const published: IngestRaw[] = [];
  const publisher = {
    publish: (message: IngestRaw): Promise<string> => {
      published.push(message);
      return Promise.resolve(`${String(published.length)}-0`);
    },
  };
  const pipeline = new IngestPipeline(new RawStore(objects, new MemoryDigestIndex()), publisher, () => NOW);
  const credentials = new MemoryCredentialSource(
    options.credentials ??
      new Map<string, MetaCredentialLookup>([
        ["cred-1", { status: "active", credential: CREDENTIAL, secretEnc: "enc-1" }],
        ["cred-2", { status: "active", credential: { ...CREDENTIAL, token: "tok_two" }, secretEnc: "enc-2" }],
      ]),
  );
  const pending: PendingWatermark[] = [];
  const watermarks = new MemoryWatermarkStore();
  const markPending = watermarks.markPending.bind(watermarks);
  watermarks.markPending = (input) => {
    events.push("pending");
    pending.push(input);
    return markPending(input);
  };
  const takeToken = jest.fn<Promise<void>, [number?]>(() => Promise.resolve());
  const context: PullContext = {
    job: {} as unknown as Job,
    signal: new AbortController().signal,
    takeToken,
    ingest: (input) => pipeline.ingest(input),
  };
  const handler = createMetaPullHandler({
    graph: graphClient(graph),
    accounts: new MemoryAccountDirectory(options.accounts ?? [account, otherAccount]),
    credentials,
    watermarks,
    fx: new MemoryFxLookup(new Set(options.officialRates ?? [])),
    now: () => NOW,
    ...options.deps,
  });
  const run = (data: never): Promise<MetaPullOutcome> => handler(data, context);
  return { run, graph, objects, published, credentials, watermarks, events, pending, takeToken };
}

function storedPayload(objects: MemoryObjectStore, r2Key: string): unknown {
  const stored = objects.objects.get(r2Key);
  if (!stored) {
    throw new Error(`no object at ${r2Key}`);
  }
  return JSON.parse(zstdDecompressSync(Buffer.from(stored.body)).toString("utf8"));
}

describe("meta pull handler, delivery", () => {
  it("stores the raw payload on R2 and publishes one contract valid ingest.raw message", async () => {
    const { run, objects, published } = setup();
    const outcome = await run(job());
    expect(published).toHaveLength(1);
    const message = IngestRaw.parse(published[0]);
    expect(message).toMatchObject({
      schema_version: 1,
      source: "meta",
      account_id: ACCOUNT,
      kind: "delivery",
      reporting_date: "2026-12-12",
      hourly_unavailable: false,
      fetched_at: NOW.toISOString(),
    });
    expect(message.hours).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    expect(message.r2_key).toBe(`raw/meta/2026-12-12/${ACCOUNT}_${message.sha256}.json.zst`);
    const payload = storedPayload(objects, message.r2_key);
    expect(payload).toEqual({ data: goldenInsights().data, paging: {} });
    expect(createHash("sha256").update(JSON.stringify(payload)).digest("hex")).toBe(message.sha256);
    expect(outcome).toMatchObject({ status: "ingested", kind: "delivery", reportingDate: "2026-12-12", rows: 4 });
  });

  it("reads every page of a multi page fixture into the one payload", async () => {
    const { run, graph, objects, published } = setup({ edges: { insights: chunk(goldenInsights().data, 1) } });
    await run(job());
    expect(graph.calls).toHaveLength(4);
    const message = IngestRaw.parse(published[0]);
    expect((storedPayload(objects, message.r2_key) as { data: Row[] }).data).toHaveLength(4);
  });

  it("takes one rate limit token for every request it sends to Meta", async () => {
    const { run, graph, takeToken } = setup({ edges: { insights: chunk(goldenInsights().data, 1) } });
    await run(job());
    expect(takeToken).toHaveBeenCalledTimes(graph.calls.length);
  });

  it("covers only the hours that have started when the Reporting Date is today", async () => {
    const { run, published } = setup();
    await run(job({ date: "2026-12-13" }));
    expect(published[0]?.hours).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("asks Meta for the Ad Account local dates of a Reporting Date", async () => {
    const phoenix = { ...account, timezone: "America/Phoenix" };
    const { run, graph } = setup({ accounts: [phoenix] });
    await run(job());
    expect(JSON.parse(graph.calls[0]?.params.get("time_range") ?? "null")).toEqual({
      since: "2026-12-11",
      until: "2026-12-12",
    });
  });

  it("marks the hours pending before it calls Meta", async () => {
    const { run, events, pending } = setup();
    await run(job());
    expect(events[0]).toBe("pending");
    expect(pending).toEqual([
      {
        adAccountId: ACCOUNT_UUID,
        reportingDate: "2026-12-12",
        hours: Array.from({ length: 24 }, (_, hour) => hour),
        kind: "delivery",
        hourlyUnavailable: false,
      },
    ]);
  });

  it("flags fx_provisional when a non USD account has no official rate for the date", async () => {
    const { run, published } = setup();
    await run(job());
    expect(published[0]?.fx_provisional).toBe(true);
  });

  it("clears fx_provisional when the official rate exists, and for a USD account", async () => {
    const official = setup({ officialRates: ["VND|2026-12-12"] });
    await official.run(job());
    expect(official.published[0]?.fx_provisional).toBe(false);
    const usd = setup({ accounts: [{ ...account, currency: "USD" }] });
    await usd.run(job());
    expect(usd.published[0]?.fx_provisional).toBe(false);
  });

  it("pulls a whole day with hourly_unavailable when the job asks for daily granularity", async () => {
    const { run, graph, published, pending } = setup();
    await run(job({ date: "2026-07-01", granularity: "daily", tier: "backfill" }));
    const message = IngestRaw.parse(published[0]);
    expect(message).toMatchObject({ reporting_date: "2026-07-01", hours: [], hourly_unavailable: true });
    expect(graph.calls[0]?.params.has("breakdowns")).toBe(false);
    expect(pending[0]).toMatchObject({ hours: [0], hourlyUnavailable: true, reportingDate: "2026-07-01" });
  });

  it("falls back to a daily pull for a day older than the platform keeps hourly data", async () => {
    const { run, published } = setup();
    await run(job({ date: "2026-07-01", tier: "backfill" }));
    expect(published[0]).toMatchObject({ hours: [], hourly_unavailable: true });
  });

  it("sizes the pages by the Lookback Tier of the job", async () => {
    const hot = setup();
    await hot.run(job());
    expect(hot.graph.calls[0]?.params.get("limit")).toBe(String(TIER_PARAMS.hot.pageLimit));
    const backfill = setup();
    await backfill.run(job({ tier: "backfill" }));
    expect(backfill.graph.calls[0]?.params.get("limit")).toBe(String(TIER_PARAMS.backfill.pageLimit));
    const aged = setup();
    await aged.run(job({ date: "2026-12-08" }));
    expect(aged.graph.calls[0]?.params.get("limit")).toBe(String(TIER_PARAMS.stabilization.pageLimit));
  });

  it("does not publish a second time for a payload with the same sha", async () => {
    const { run, published, objects } = setup();
    const first = await run(job());
    const second = await run(job());
    expect(first).toMatchObject({ status: "ingested", ingest: { status: "published" } });
    expect(second).toMatchObject({ status: "ingested", ingest: { status: "unchanged" } });
    expect(published).toHaveLength(1);
    expect(objects.puts).toBe(1);
  });

  it("publishes an empty payload so that quiet hours can still get a watermark", async () => {
    const { run, published } = setup({ edges: { insights: [[]] } });
    const outcome = await run(job());
    expect(published).toHaveLength(1);
    expect(outcome).toMatchObject({ rows: 0 });
  });

  it("publishes again when more hours have started, even if Meta returns the same rows", async () => {
    let clock = new Date("2026-12-13T03:05:00.000Z");
    const { run, published } = setup({ edges: { insights: [[]] }, deps: { now: () => clock } });
    await run(job({ date: "2026-12-13" }));
    clock = new Date("2026-12-13T16:30:00.000Z");
    const later = await run(job({ date: "2026-12-13" }));
    expect(later).toMatchObject({ status: "ingested", ingest: { status: "published" } });
    expect(published.map((message) => message.hours)).toEqual([
      Array.from({ length: 11 }, (_, hour) => hour),
      Array.from({ length: 24 }, (_, hour) => hour),
    ]);
    const again = await run(job({ date: "2026-12-13" }));
    expect(again).toMatchObject({ status: "ingested", ingest: { status: "unchanged" } });
    expect(published).toHaveLength(2);
  });
});

describe("meta pull handler, delivery by country", () => {
  it("pulls the day by country, without the hour breakdown, and publishes a delivery_country message", async () => {
    const { run, graph, published, pending } = setup({ officialRates: [] });
    const outcome = await run(job({ kind: "delivery_country" }));
    const params = graph.calls[0]?.params;
    expect(params?.get("breakdowns")).toBe("country");
    expect(JSON.parse(params?.get("time_range") ?? "null")).toEqual({ since: "2026-12-12", until: "2026-12-12" });
    const message = IngestRaw.parse(published[0]);
    expect(message).toMatchObject({
      kind: "delivery_country",
      reporting_date: "2026-12-12",
      hours: [],
      hourly_unavailable: false,
      fx_provisional: true,
    });
    expect(message.r2_key).not.toContain("hours-");
    expect(pending).toEqual([
      {
        adAccountId: ACCOUNT_UUID,
        reportingDate: "2026-12-12",
        hours: [0],
        kind: "delivery_country",
        hourlyUnavailable: false,
      },
    ]);
    expect(outcome).toMatchObject({ status: "ingested", kind: "delivery_country", rows: 4 });
  });

  it("is a payload of its own next to the delivery payload of the same day", async () => {
    const { run, published } = setup();
    await run(job());
    const country = await run(job({ kind: "delivery_country" }));
    expect(country).toMatchObject({ ingest: { status: "published" } });
    expect(published.map((message) => message.kind)).toEqual(["delivery", "delivery_country"]);
  });

  it("sizes the pages by the Lookback Tier and clears fx_provisional with an official rate", async () => {
    const { run, graph, published } = setup({ officialRates: ["VND|2026-12-12"] });
    await run(job({ kind: "delivery_country", tier: "backfill" }));
    expect(graph.calls[0]?.params.get("limit")).toBe(String(TIER_PARAMS.backfill.pageLimit));
    expect(published[0]?.fx_provisional).toBe(false);
  });
});

describe("meta pull handler, structure", () => {
  const edges: Record<string, EdgeReply> = {
    campaigns: [[{ id: "9900000012001", name: "Puzzle VN", effective_status: "ACTIVE" }]],
    adsets: [
      [{ id: "9900000014001", campaign_id: "9900000012001", promoted_object: { application_id: "9900000015001" } }],
    ],
    ads: [
      [
        { id: "9900000013002", campaign_id: "9900000012001", creative: { image_hash: "abc123" } },
        { id: "9900000013001", campaign_id: "9900000012001", creative: { video_id: "9900000017001" } },
      ],
    ],
  };

  it("stores the campaign, ad set and ad lists in one structure message", async () => {
    const { run, objects, published, pending } = setup({ edges });
    const outcome = await run(job({ kind: "structure", date: "2026-12-13" }));
    const message = IngestRaw.parse(published[0]);
    expect(message).toMatchObject({
      source: "meta",
      account_id: ACCOUNT,
      kind: "structure",
      reporting_date: "2026-12-13",
      hours: [],
      hourly_unavailable: false,
      fx_provisional: false,
    });
    const payload = storedPayload(objects, message.r2_key) as Record<string, Row[]>;
    expect(Object.keys(payload).sort()).toEqual(["ads", "adsets", "campaigns"]);
    expect(payload.ads?.map((row) => row.id)).toEqual(["9900000013001", "9900000013002"]);
    expect(outcome).toMatchObject({ status: "ingested", kind: "structure", rows: 4 });
    expect(pending).toEqual([
      {
        adAccountId: ACCOUNT_UUID,
        reportingDate: "2026-12-13",
        hours: [0],
        kind: "structure",
        hourlyUnavailable: false,
      },
    ]);
  });

  it("names the placeholder Campaigns of the Ad Account by reading them by id", async () => {
    const asked: [string, number][] = [];
    const unlisted = {
      find: (adAccountId: string, limit: number): Promise<string[]> => {
        asked.push([adAccountId, limit]);
        return Promise.resolve(["9900000012009"]);
      },
    };
    const { run, graph, objects, published } = setup({
      edges: {
        ...edges,
        "9900000012009": { status: 200, body: { id: "9900000012009", name: "Old", effective_status: "ARCHIVED" } },
        "9900000012009/adsets": [[]],
        "9900000012009/ads": [[]],
      },
      deps: { unlisted },
    });
    const outcome = await run(job({ kind: "structure", date: "2026-12-13" }));

    expect(asked).toEqual([[ACCOUNT_UUID, MAX_UNLISTED_CAMPAIGNS]]);
    expect(graph.calls.some((call) => call.path.endsWith("/9900000012009"))).toBe(true);
    const payload = storedPayload(objects, IngestRaw.parse(published[0]).r2_key) as Record<string, Row[]>;
    expect(payload.campaigns?.map((row) => row.id)).toEqual(["9900000012001", "9900000012009"]);
    expect(outcome).toMatchObject({ status: "ingested", rows: 5 });
  });

  it("reads no insights for a structure job", async () => {
    const { run, graph } = setup({ edges });
    await run(job({ kind: "structure", date: "2026-12-13" }));
    expect(graph.calls.every((call) => call.edge !== "insights")).toBe(true);
  });
});

describe("meta pull handler, Meta errors", () => {
  const authError: EdgeReply = {
    status: 400,
    body: { error: { message: "Error validating access token", code: 190, error_subcode: 463, fbtrace_id: "Abc" } },
  };

  it("marks the credential as failed and stops the job when Meta rejects the token", async () => {
    const { run, credentials, published } = setup({ edges: { insights: authError } });
    const failure = await run(job()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnrecoverableError);
    expect(credentials.failures).toHaveLength(1);
    expect(credentials.failures[0]).toMatchObject({
      credentialId: "cred-1",
      failure: {
        at: NOW,
        secretEnc: "enc-1",
        ref: { kind: "AUTH", code: 190, subcode: 463, fbtraceId: "Abc", httpStatus: 400 },
      },
    });
    expect(published).toHaveLength(0);
  });

  it("never puts the token into the failure it records or throws", async () => {
    const { run, credentials } = setup({ edges: { insights: authError } });
    const failure = await run(job()).catch((error: unknown) => error);
    expect((failure as Error).message).not.toContain(CREDENTIAL.token);
    expect(JSON.stringify(credentials.failures)).not.toContain(CREDENTIAL.token);
  });

  it("stops every later job of that account without calling Meta again", async () => {
    const { run, graph, credentials } = setup({
      edges: { insights: authError, campaigns: [[]], adsets: [[]], ads: [[]] },
    });
    await run(job()).catch(() => undefined);
    const callsAfterFailure = graph.calls.length;
    const later = await run(job({ date: "2026-12-11" }));
    const structure = await run(job({ kind: "structure", date: "2026-12-13" }));
    expect(later).toEqual({ status: "skipped", reason: "credential_unusable" });
    expect(structure).toEqual({ status: "skipped", reason: "credential_unusable" });
    expect(graph.calls).toHaveLength(callsAfterFailure);
    expect(credentials.failures).toHaveLength(1);
  });

  it("keeps pulling the other Ad Accounts whose credential is fine", async () => {
    const { run, published } = setup({ edges: { insights: authError } });
    await run(job()).catch(() => undefined);
    const ok = setup();
    await ok.run(job({ accountId: otherAccount.externalId }));
    expect(ok.published).toHaveLength(1);
    expect(published).toHaveLength(0);
  });

  it("treats a missing permission on one Ad Account as a stop for that job, not a bad token", async () => {
    for (const code of [200, 294]) {
      const denied: EdgeReply = {
        status: 403,
        body: { error: { message: "User does not have permission on this ad account", code, fbtrace_id: "Def" } },
      };
      const { run, credentials } = setup({ edges: { insights: denied } });
      await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
      expect(credentials.failures).toHaveLength(0);
      expect(await credentials.load("cred-1")).toMatchObject({ status: "active" });
    }
  });

  it("marks the credential as failed for a session error (code 102)", async () => {
    const session: EdgeReply = { status: 400, body: { error: { message: "Session key invalid", code: 102 } } };
    const { run, credentials } = setup({ edges: { insights: session } });
    await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(credentials.failures).toHaveLength(1);
  });

  it("marks the credential as failed when its app secret is wrong, which Meta reports as code 100", async () => {
    const wrongSecret: EdgeReply = {
      status: 400,
      body: { error: { message: "Invalid appsecret_proof provided in the API argument", code: 100 } },
    };
    const { run, credentials } = setup({ edges: { insights: wrongSecret } });
    await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(credentials.failures).toMatchObject([{ credentialId: "cred-1", failure: { ref: { code: 100 } } }]);
  });

  it("turns a quota error into a rate limit wait of the time Meta gives", async () => {
    const quota: EdgeReply = {
      status: 400,
      body: { error: { message: "Too many calls", code: 80000 } },
      headers: {
        "x-business-use-case-usage": JSON.stringify({
          "9900000011001": [{ call_count: 100, estimated_time_to_regain_access: 5 }],
        }),
      },
    };
    const { run, credentials, published } = setup({ edges: { insights: quota } });
    const failure = await run(job()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RateLimitedError);
    expect(failure).toMatchObject({ origin: "platform", retryAfterMs: 5 * 60_000 });
    expect(credentials.failures).toHaveLength(0);
    expect(published).toHaveLength(0);
  });

  it("waits a whole window when Meta gives no time to regain access", async () => {
    const quota: EdgeReply = { status: 400, body: { error: { message: "Application request limit", code: 4 } } };
    const { run } = setup({ edges: { insights: quota } });
    const failure = await run(job()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RateLimitedError);
    expect((failure as RateLimitedError).retryAfterMs).toBe(60 * 60_000);
  });

  it("lets a Meta server error through as it is, so that BullMQ retries with backoff", async () => {
    const down: EdgeReply = { status: 500, body: { error: { message: "Unknown error", code: 2 } } };
    const { run, credentials } = setup({ edges: { insights: down } });
    const failure = await run(job()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GraphApiError);
    expect(failure).not.toBeInstanceOf(UnrecoverableError);
    expect(credentials.failures).toHaveLength(0);
  });

  it("gives up at once on a request Meta calls invalid", async () => {
    const invalid: EdgeReply = { status: 400, body: { error: { message: "Invalid parameter", code: 100 } } };
    const { run, credentials } = setup({ edges: { insights: invalid } });
    await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(credentials.failures).toHaveLength(0);
  });
});

describe("meta pull handler, jobs it leaves alone", () => {
  it("rejects job data that is not a Meta delivery or structure job", async () => {
    const { run } = setup();
    await expect(run(job({ platform: "google" }))).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(run(job({ kind: "cohort" }))).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("fails for an Ad Account that is not in the directory", async () => {
    const { run } = setup({ accounts: [] });
    await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("skips an Ad Account that is not tracked", async () => {
    const { run, graph, pending } = setup({ accounts: [{ ...account, isTracked: false }] });
    expect(await run(job())).toEqual({ status: "skipped", reason: "untracked" });
    expect(graph.calls).toHaveLength(0);
    expect(pending).toHaveLength(0);
  });

  it("skips an Ad Account without a credential and keeps its hours pending", async () => {
    const { run, graph, pending } = setup({ accounts: [{ ...account, credentialId: null }] });
    expect(await run(job())).toEqual({ status: "skipped", reason: "no_credential" });
    expect(graph.calls).toHaveLength(0);
    expect(pending).toHaveLength(1);
  });

  it("skips a credential that is already in error or disabled", async () => {
    for (const reason of ["error", "disabled", "missing"] as const) {
      const { run, graph } = setup({ credentials: new Map([["cred-1", { status: "unusable", reason }]]) });
      expect(await run(job())).toEqual({ status: "skipped", reason: "credential_unusable" });
      expect(graph.calls).toHaveLength(0);
    }
  });

  it("skips a Reporting Date that has not started", async () => {
    const { run, graph, pending } = setup();
    expect(await run(job({ date: "2026-12-14" }))).toEqual({ status: "skipped", reason: "not_started" });
    expect(graph.calls).toHaveLength(0);
    expect(pending).toHaveLength(0);
  });

  it("fails for an Ad Account with a time zone Meta cannot have given", async () => {
    const { run } = setup({ accounts: [{ ...account, timezone: "Mars/Olympus" }] });
    await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("fails, without retry, and marks the credential when its stored secret cannot be read", async () => {
    const marked: { credentialId: string; at: Date; message: string }[] = [];
    const { run, graph } = setup({
      deps: {
        credentials: {
          load: () => Promise.reject(new CredentialUnreadableError("bad key")),
          markFailed: () => Promise.reject(new Error("Meta never saw this credential")),
          markUnreadable: (credentialId, at, message) => {
            marked.push({ credentialId, at, message });
            return Promise.resolve();
          },
        },
      },
    });
    await expect(run(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(marked).toEqual([{ credentialId: account.credentialId, at: expect.any(Date) as Date, message: "bad key" }]);
    expect(graph.calls).toHaveLength(0);
  });
});
