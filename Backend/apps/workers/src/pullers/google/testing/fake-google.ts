import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { zstdDecompressSync } from "node:zlib";

import { z } from "zod";

import {
  IngestPipeline,
  RawStore,
  pullJobDataSchema,
  type IngestInput,
  type PullContext,
  type PullHandler,
  type PullJobData,
} from "../../../runtime";
import { MemoryDigestIndex, MemoryObjectStore } from "../../../runtime/testing/memory-stores";
import { createGooglePullHandler } from "../puller";

import type { IngestRaw } from "../../../runtime/contract";
import type {
  GoogleAccountRecord,
  GooglePullResult,
  GoogleAccountStore,
  GoogleCredentialRecord,
  PendingWatermarks,
  WatermarkWriter,
} from "../types";
import type { Job } from "bullmq";

export const TOKEN_URI = "https://oauth2.googleapis.com/token";
export const ADS_ROOT = "https://googleads.googleapis.com";
export const CLIENT_EMAIL = "reader@example-project.iam.gserviceaccount.com";
export const MCC = "7837843880";
export const CUSTOMER = "9900000002";

const KEY_PAIR = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

export const SECRET_PLAIN = JSON.stringify({
  client_email: CLIENT_EMAIL,
  private_key: KEY_PAIR.privateKey,
  token_uri: TOKEN_URI,
});

export const readableSecrets = { decrypt: (stored: string): string => (stored === "enc:ok" ? SECRET_PLAIN : stored) };

const FIXTURE_DIR = resolve(__dirname, "../../../../../../contracts/fixtures");

const searchRowSchema = z.looseObject({
  campaign: z.looseObject({ id: z.string() }),
  adGroupAd: z.looseObject({ ad: z.looseObject({ id: z.string() }) }),
  segments: z.looseObject({ date: z.string(), hour: z.number() }),
  metrics: z.record(z.string(), z.string()),
});

export type SearchRow = z.output<typeof searchRowSchema>;

const searchFixtureSchema = z.looseObject({ results: z.array(searchRowSchema) });

// The golden fixture of CTR-005: five hourly rows of one Ad on 2026-12-12, hours 10 to 14.
export function readSearchFixture(): { results: SearchRow[] } {
  const path = resolve(FIXTURE_DIR, "google-cost-micros/input/google_search_response.json");
  return searchFixtureSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export interface AdsCall {
  url: string;
  headers: Record<string, string>;
  query: string;
  pageToken: string | undefined;
}

export type AdsHandler = (call: AdsCall, index: number) => Response | Promise<Response>;

export interface FakeGoogle {
  fetch: jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;
  tokenCalls(): number;
  adsCalls: AdsCall[];
}

export function fakeGoogle(options: { ads: AdsHandler; token?: () => Response }): FakeGoogle {
  let tokens = 0;
  const adsCalls: AdsCall[] = [];
  const mock = jest.fn((url: string, init?: RequestInit): Promise<Response> => {
    if (url === TOKEN_URI) {
      tokens += 1;
      return Promise.resolve(
        options.token?.() ?? jsonResponse(200, { access_token: `access-${String(tokens)}`, expires_in: 3600 }),
      );
    }
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as { query: string; pageToken?: string }) : null;
    const call: AdsCall = {
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      query: body?.query ?? "",
      pageToken: body?.pageToken,
    };
    adsCalls.push(call);
    return Promise.resolve(options.ads(call, adsCalls.length - 1));
  });
  return { fetch: mock, tokenCalls: () => tokens, adsCalls };
}

export function page(results: readonly unknown[], nextPageToken?: string): Response {
  return jsonResponse(200, { results, ...(nextPageToken === undefined ? {} : { nextPageToken }) });
}

export type StoreEvent = { type: "pending"; input: PendingWatermarks } | { type: "credential-error"; code: string };

export class MemoryGoogleStore implements GoogleAccountStore, WatermarkWriter {
  readonly events: StoreEvent[] = [];
  officialFx = new Set<string>();

  constructor(public account: GoogleAccountRecord | null) {}

  findAccount(): Promise<GoogleAccountRecord | null> {
    return Promise.resolve(this.account);
  }

  markCredentialError(_credentialId: string, errorCode: string): Promise<void> {
    this.events.push({ type: "credential-error", code: errorCode });
    if (this.account?.credential) {
      this.account = { ...this.account, credential: { ...this.account.credential, status: "error" } };
    }
    return Promise.resolve();
  }

  hasOfficialFxRate(currency: string, reportingDate: string): Promise<boolean> {
    return Promise.resolve(this.officialFx.has(`${currency}|${reportingDate}`));
  }

  markPending(input: PendingWatermarks): Promise<void> {
    this.events.push({ type: "pending", input });
    return Promise.resolve();
  }
}

export function credentialRecord(overrides: Partial<GoogleCredentialRecord> = {}): GoogleCredentialRecord {
  return { id: "11111111-1111-4111-8111-111111111111", status: "active", secretEnc: "enc:ok", meta: {}, ...overrides };
}

export function accountRecord(overrides: Partial<GoogleAccountRecord> = {}): GoogleAccountRecord {
  return {
    adAccountId: "22222222-2222-4222-8222-222222222222",
    externalId: CUSTOMER,
    currency: "USD",
    timezone: "Asia/Ho_Chi_Minh",
    isTracked: true,
    credential: credentialRecord(),
    ...overrides,
  };
}

export interface PullHarness {
  objects: MemoryObjectStore;
  published: IngestRaw[];
  tokensTaken: () => number;
  quotaGroups: Set<string | undefined>;
  // The operations of the daily quota the pulls so far cost.
  operations: () => number;
  context(overrides?: { signal?: AbortSignal; queue?: string }): PullContext;
  decodeObject(key: string): unknown;
}

export function pullHarness(): PullHarness {
  const objects = new MemoryObjectStore();
  const published: IngestRaw[] = [];
  const pipeline = new IngestPipeline(
    new RawStore(objects, new MemoryDigestIndex()),
    {
      publish: (message) => {
        published.push(message);
        return Promise.resolve(`${String(published.length)}-0`);
      },
    },
    () => new Date("2026-12-12T13:31:00Z"),
  );
  let taken = 0;
  let operations = 0;
  const quotaGroups = new Set<string | undefined>();
  return {
    objects,
    published,
    tokensTaken: () => taken,
    quotaGroups,
    operations: () => operations,
    context: (overrides = {}) => ({
      job: { id: "job-1", queueName: overrides.queue ?? "delivery-hot" } as unknown as Job,
      signal: overrides.signal ?? new AbortController().signal,
      takeToken: (_cost, quota) => {
        taken += 1;
        operations += quota?.operations ?? 0;
        quotaGroups.add(quota?.group);
        return Promise.resolve();
      },
      ingest: (input: IngestInput) => pipeline.ingest(input),
    }),
    decodeObject: (key) => {
      const stored = objects.objects.get(key);
      if (!stored) {
        throw new Error(`no object ${key}`);
      }
      return JSON.parse(zstdDecompressSync(stored.body).toString("utf8")) as unknown;
    },
  };
}

export interface BuiltPuller {
  handler: PullHandler<GooglePullResult>;
  google: FakeGoogle;
  store: MemoryGoogleStore;
  harness: PullHarness;
  warnings: string[];
}

export interface BuildOptions {
  ads?: AdsHandler;
  token?: () => Response;
  account?: GoogleAccountRecord | null;
  nowIso?: string;
  hourlyRetentionDays?: number;
  maxPayloadBytes?: number;
}

// The puller reads by day unless it is given a retention; most specs describe the hourly read, so they get one.
const HOURLY_FIXTURE_RETENTION_DAYS = 30;

export const DEFAULT_NOW = "2026-12-12T13:30:00Z";

export function buildPuller(options: BuildOptions = {}): BuiltPuller {
  const google = fakeGoogle({
    ads: options.ads ?? (() => page([])),
    ...(options.token === undefined ? {} : { token: options.token }),
  });
  const store = new MemoryGoogleStore(options.account === undefined ? accountRecord() : options.account);
  const harness = pullHarness();
  const nowMs = Date.parse(options.nowIso ?? DEFAULT_NOW);
  const warnings: string[] = [];
  const handler = createGooglePullHandler({
    accounts: store,
    watermarks: store,
    secrets: readableSecrets,
    fetch: google.fetch,
    logger: { info: () => undefined, warn: (message) => void warnings.push(message) },
    now: () => nowMs,
    hourlyRetentionDays: options.hourlyRetentionDays ?? HOURLY_FIXTURE_RETENTION_DAYS,
    ...(options.maxPayloadBytes === undefined ? {} : { maxPayloadBytes: options.maxPayloadBytes }),
  });
  return { handler, google, store, harness, warnings };
}

export function pullData(overrides: Record<string, unknown> = {}): PullJobData {
  return pullJobDataSchema.parse({
    platform: "google",
    accountId: CUSTOMER,
    date: "2026-12-12",
    kind: "delivery",
    ...overrides,
  });
}
