import { zstdDecompressSync } from "node:zlib";

import { AdjustClient, type FetchLike } from "@adintel/platform-clients";

import { IngestPipeline, RawStore, type PullContext } from "../../../runtime";
import { IngestRaw } from "../../../runtime/contract";
import { MemoryDigestIndex, MemoryObjectStore } from "../../../runtime/testing/memory-stores";

import type { AdjustTrackedApp, CohortBatchPlan, PlannedPull } from "../plan";
import type {
  AdjustAppDirectory,
  AdjustCountryCoverage,
  AdjustCredentialStore,
  AdjustRefusedApps,
  AdjustTokenSignal,
  AdjustVisibleApps,
  BatchEnqueuer,
  CohortBatchEvents,
  CohortBatchNotice,
  CohortBatchPublishStatus,
  PullEnqueuer,
} from "../ports";
import type { Job } from "bullmq";

export interface MemoryIngest {
  objects: MemoryObjectStore;
  messages: IngestRaw[];
  pipeline: IngestPipeline;
  takeToken: jest.Mock<Promise<void>, [number?]>;
  context(): PullContext;
  payloadOf(message: IngestRaw): string;
}

export function memoryIngest(): MemoryIngest {
  const objects = new MemoryObjectStore();
  const messages: IngestRaw[] = [];
  const publisher = {
    publish: (message: IngestRaw): Promise<string> => {
      messages.push(IngestRaw.parse(message));
      return Promise.resolve(`${String(messages.length)}-0`);
    },
  };
  const takeToken = jest.fn<Promise<void>, [number?]>(() => Promise.resolve());
  const pipeline = new IngestPipeline(
    new RawStore(objects, new MemoryDigestIndex()),
    publisher,
    () => new Date("2026-12-13T05:20:00Z"),
  );
  return {
    objects,
    messages,
    pipeline,
    takeToken,
    context: () => ({
      job: {} as unknown as Job,
      signal: new AbortController().signal,
      takeToken: (cost) => takeToken(cost),
      ingest: (input) => pipeline.ingest(input),
    }),
    payloadOf: (message) => {
      const stored = objects.objects.get(message.r2_key);
      if (!stored) {
        throw new Error(`no object stored under ${message.r2_key}`);
      }
      return Buffer.from(zstdDecompressSync(stored.body)).toString("utf8");
    },
  };
}

export type FetchMock = jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;

export function jsonFetch(body: unknown, status = 200): FetchMock {
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })),
  );
}

export function queryOf(fetchMock: FetchMock): URLSearchParams {
  const call = fetchMock.mock.calls[0];
  if (call === undefined) {
    throw new Error("fetch was not called");
  }
  return new URL(call[0]).searchParams;
}

export class MemoryCredentials implements AdjustCredentialStore {
  rejected: string[] = [];

  constructor(public token: string | null = "fixture-adjust-api-token") {}

  activeToken(): Promise<string | null> {
    return Promise.resolve(this.token);
  }

  markRejected(reason: string): Promise<void> {
    this.rejected.push(reason);
    this.token = null;
    return Promise.resolve();
  }
}

// Each remembered token expires `ttlMs` after it was remembered, read against the clock `now`.
export class MemoryRefusedApps implements AdjustRefusedApps {
  expiresAt = new Map<string, number>();

  constructor(
    public ttlMs = 6 * 60 * 60 * 1000,
    public now: () => number = () => Date.now(),
  ) {}

  refused(credentialKey: string, appTokens: readonly string[]): Promise<Set<string>> {
    const at = this.now();
    return Promise.resolve(
      new Set(appTokens.filter((token) => (this.expiresAt.get(`${credentialKey}:${token}`) ?? 0) > at)),
    );
  }

  remember(credentialKey: string, appTokens: readonly string[]): Promise<void> {
    for (const token of appTokens) {
      this.expiresAt.set(`${credentialKey}:${token}`, this.now() + this.ttlMs);
    }
    return Promise.resolve();
  }
}

// A filters_data answer listing `appTokens`, or `status` with no apps.
export function appsListing(appTokens: readonly string[], status = 200): FetchMock {
  return jsonFetch(status === 200 ? { apps: appTokens.map((id) => ({ id, name: id, stores: {} })) } : {}, status);
}

// filters_data answering each listing in turn: a list of app tokens, or an HTTP status with no apps. The last answer
// repeats once the others are used up.
export function appsListings(...answers: readonly (readonly string[] | number)[]): FetchMock {
  let next = 0;
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>((url, init) => {
    const answer = answers[Math.min(next, answers.length - 1)] ?? [];
    next += 1;
    return typeof answer === "number" ? appsListing([], answer)(url, init) : appsListing(answer)(url, init);
  });
}

// Lists the apps through the real AdjustClient over `fetch`, so a failed listing fails the way it does in production,
// and keeps each credential's list for `ttlMs`, read against the clock `now`. `fresh` lists again once the kept list
// is `minAgeMs` old.
export class MemoryVisibleApps implements AdjustVisibleApps {
  private readonly lists = new Map<string, { apps: Set<string>; listedAt: number }>();

  constructor(
    public fetch: FetchLike,
    public ttlMs = 15 * 60 * 1000,
    public now: () => number = () => Date.now(),
    public minAgeMs = 60 * 1000,
  ) {}

  visible(credentialKey: string, apiToken: string): Promise<Set<string>> {
    return this.read(credentialKey, apiToken, this.ttlMs);
  }

  fresh(credentialKey: string, apiToken: string): Promise<Set<string>> {
    return this.read(credentialKey, apiToken, this.minAgeMs);
  }

  private async read(credentialKey: string, apiToken: string, maxAgeMs: number): Promise<Set<string>> {
    const cached = this.lists.get(credentialKey);
    if (cached !== undefined && this.now() - cached.listedAt < maxAgeMs) {
      return cached.apps;
    }
    const listedAt = this.now();
    const listings = await new AdjustClient({ fetch: this.fetch }).listApps(apiToken);
    const apps = new Set(listings.map((listing) => listing.appToken));
    this.lists.set(credentialKey, { apps, listedAt });
    return apps;
  }
}

export class MemoryApps implements AdjustAppDirectory {
  constructor(public apps: AdjustTrackedApp[] = []) {}

  trackedApps(): Promise<AdjustTrackedApp[]> {
    return Promise.resolve(this.apps);
  }
}

export class MemoryCountryCoverage implements AdjustCountryCoverage {
  asked: { tokens: string[]; from: string; to: string }[] = [];

  constructor(public covered: string[] = []) {}

  uncovered(appTokens: readonly string[], range: { from: string; to: string }): Promise<string[]> {
    this.asked.push({ tokens: [...appTokens], ...range });
    return Promise.resolve(appTokens.filter((token) => !this.covered.includes(token)));
  }
}

export class MemoryTokenSignal implements AdjustTokenSignal {
  constructor(public pending: string[] = []) {}

  take(): Promise<string[]> {
    const taken = this.pending;
    this.pending = [];
    return Promise.resolve(taken);
  }
}

export class RecordingEvents implements CohortBatchEvents {
  notices: CohortBatchNotice[] = [];

  publishCompleted(notice: CohortBatchNotice): Promise<CohortBatchPublishStatus> {
    const duplicate = this.notices.some((seen) => seen.batchDate === notice.batchDate);
    if (duplicate) {
      return Promise.resolve("duplicate");
    }
    this.notices.push(notice);
    return Promise.resolve("published");
  }
}

export class RecordingPullEnqueuer implements PullEnqueuer {
  enqueued: PlannedPull[][] = [];

  enqueue(pulls: readonly PlannedPull[]): Promise<void> {
    this.enqueued.push([...pulls]);
    return Promise.resolve();
  }
}

export class RecordingBatchEnqueuer implements BatchEnqueuer {
  plans: CohortBatchPlan[] = [];

  enqueue(plan: CohortBatchPlan): Promise<"created" | "exists"> {
    if (this.plans.some((seen) => seen.parentJobId === plan.parentJobId)) {
      return Promise.resolve("exists");
    }
    this.plans.push(plan);
    return Promise.resolve("created");
  }
}

// What Adjust answered in the spike for an app token the API token cannot read, asked alone.
export const INVALID_APP_TOKENS_BODY = {
  error_code: "request_error",
  error_desc: "Invalid app tokens. No apps matching the given app filters combination loc=app_tokens",
};

export const unusedFetch: FetchLike = () => Promise.reject(new Error("fetch must not be called"));

function daysBetween(period: string): string[] {
  const [from = "", to = ""] = period.split(":");
  const days: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

// An Adjust that answers the query it gets: one row per requested day for each app token of `app_token__in`, so a pull
// of any range and any app group sees rows inside it. `statusByToken` is looked up by the whole `app_token__in` value
// (one token, or a group joined by ","): a match gets that HTTP status and no body instead. `statusByApp` refuses every
// call whose group holds one of its apps. `unreadable` behaves as the spike measured an app token the API token cannot
// read: asked alone, or in a group of only such apps, it gets 400 "Invalid app tokens"; in a group with readable apps
// the call succeeds and its rows are simply missing.
export function reportingFetch(
  statusByToken: Record<string, number> = {},
  statusByApp: Record<string, number> = {},
  unreadable: readonly string[] = [],
): FetchMock {
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>((url) => {
    const query = new URL(url).searchParams;
    const token = query.get("app_token__in") ?? "";
    const tokens = token.split(",");
    const status = statusByToken[token] ?? tokens.map((appToken) => statusByApp[appToken]).find(Boolean);
    if (status !== undefined) {
      return Promise.resolve(new Response("{}", { status }));
    }
    const readable = tokens.filter((appToken) => !unreadable.includes(appToken));
    if (readable.length === 0) {
      return Promise.resolve(new Response(JSON.stringify(INVALID_APP_TOKENS_BODY), { status: 400 }));
    }
    const skan = (query.get("metrics") ?? "").includes("skad_installs");
    const rows = readable.flatMap((appToken) =>
      daysBetween(query.get("date_period") ?? "").map((day) =>
        skan
          ? { day, app_token: appToken, campaign_id_network: "c1", skad_installs: "2", skad_total_installs: "3" }
          : {
              day,
              app_token: appToken,
              os_name: "android",
              campaign_id_network: "c1",
              installs: "10",
              clicks: "50",
              impressions: "900",
              ad_revenue: "1.5",
              ad_revenue_total_d0: "2.5",
            },
      ),
    );
    return Promise.resolve(new Response(JSON.stringify({ rows }), { status: 200 }));
  });
}
