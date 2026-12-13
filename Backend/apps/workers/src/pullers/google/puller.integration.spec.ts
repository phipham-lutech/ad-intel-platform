import { randomInt } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Pool } from "pg";

import { PgGoogleStore, sqlClientOf } from "./pg-store";
import { createGooglePullHandler } from "./puller";
import {
  DEFAULT_NOW,
  MemoryGoogleStore,
  accountRecord,
  fakeGoogle,
  jsonResponse,
  page,
  readSearchFixture,
  readableSecrets,
  type AdsHandler,
} from "./testing/fake-google";
import { IngestRaw } from "../../runtime/contract";
import { MemoryObjectStore } from "../../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../../runtime/testing/redis-test-kit";
import { createWorkerRuntime, type WorkerRuntime } from "../../runtime/worker-runtime";

const fixture = readSearchFixture();
const nowMs = Date.parse(DEFAULT_NOW);

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

function freshCustomerId(): string {
  return String(randomInt(1_000_000_000, 9_999_999_999));
}

const twoPages: AdsHandler = (call) =>
  call.pageToken === undefined ? page(fixture.results.slice(0, 3), "second") : page(fixture.results.slice(3));

describeRedis("Google puller on BullMQ with Redis", () => {
  let runtime: WorkerRuntime;
  let objects: MemoryObjectStore;
  let stream: string;

  beforeEach(() => {
    objects = new MemoryObjectStore();
    stream = uniqueName("ingest.raw.google");
    runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: objects,
      queuePrefix: uniqueName("bull-google"),
      streamName: stream,
      backoffBaseMs: 5,
    });
  });

  afterEach(async () => {
    await runtime.redis.del(stream);
    await runtime.close();
  });

  // The pull lock and the token bucket live in Redis outside the queue prefix, so each test uses its own Ad Account.
  function startWorker(store: MemoryGoogleStore, ads: AdsHandler, token?: () => Response): void {
    const google = fakeGoogle({ ads, ...(token === undefined ? {} : { token }) });
    const handler = createGooglePullHandler({
      accounts: store,
      watermarks: store,
      secrets: readableSecrets,
      fetch: google.fetch,
      now: () => nowMs,
    });
    runtime.startQueueWorker("delivery-hot", { pull: { google: handler } });
  }

  async function enqueue(accountId: string, extra: Record<string, unknown> = {}) {
    const job = await runtime.queue("delivery-hot").add("pull", {
      platform: "google",
      accountId,
      date: "2026-12-12",
      kind: "delivery",
      ...extra,
    });
    await waitFor(async () => (["completed", "failed"].includes(await job.getState()) ? true : undefined));
    return (await runtime.queue("delivery-hot").getJob(job.id ?? "")) ?? job;
  }

  it("pulls every page of a fixture, writes the raw file and puts one valid message on the stream", async () => {
    const customer = freshCustomerId();
    const store = new MemoryGoogleStore(accountRecord({ externalId: customer }));
    startWorker(store, twoPages);
    const job = await enqueue(customer);

    expect(await job.getState()).toBe("completed");
    expect(job.returnvalue).toMatchObject({ status: "done", value: { status: "published", rows: 5, pages: 2 } });
    const entries = await runtime.redis.xrange(stream, "-", "+");
    expect(entries).toHaveLength(1);
    const message = IngestRaw.parse(JSON.parse(entries[0]?.[1][1] ?? "null"));
    expect(message).toMatchObject({ source: "google", kind: "delivery", account_id: customer });
    expect(objects.objects.has(message.r2_key)).toBe(true);
    const stored = objects.objects.get(message.r2_key);
    const payload = JSON.parse(zstdDecompressSync(stored?.body ?? new Uint8Array()).toString("utf8")) as {
      results: unknown[];
    };
    expect(payload.results).toEqual(fixture.results);
  });

  it("does not announce a second time when the same day is pulled again", async () => {
    const customer = freshCustomerId();
    const store = new MemoryGoogleStore(accountRecord({ externalId: customer }));
    startWorker(store, twoPages);
    await enqueue(customer);
    const again = await enqueue(customer);

    expect(again.returnvalue).toMatchObject({ value: { status: "unchanged" } });
    expect(await runtime.redis.xlen(stream)).toBe(1);
    expect(objects.puts).toBe(1);
  });

  it("fails the job for good on a token error, dead letters it and publishes nothing", async () => {
    const customer = freshCustomerId();
    const store = new MemoryGoogleStore(accountRecord({ externalId: customer }));
    startWorker(store, twoPages, () => jsonResponse(400, { error: "invalid_grant" }));
    const job = await enqueue(customer);

    expect(await job.getState()).toBe("failed");
    expect(job.attemptsMade).toBe(1);
    expect(store.events.filter((event) => event.type === "credential-error")).toHaveLength(1);
    expect(await runtime.redis.xlen(stream)).toBe(0);
    const dead = await waitFor(async () => {
      const jobs = await runtime.deadLetters.queue.getJobs(["waiting", "completed", "active", "delayed"]);
      return jobs.length > 0 ? jobs : undefined;
    });
    expect(dead[0]?.data).toMatchObject({ queue: "delivery-hot" });
    expect((dead[0]?.data as { failedReason: string }).failedReason).toContain("GOOGLE_KEY_REJECTED");
  });

  it("delays the job without spending an attempt when Google says the quota is spent", async () => {
    const customer = freshCustomerId();
    const store = new MemoryGoogleStore(accountRecord({ externalId: customer }));
    startWorker(store, () => jsonResponse(429, { error: { details: [{ retryDelay: "300s" }] } }));
    const job = await runtime.queue("delivery-hot").add("pull", {
      platform: "google",
      accountId: customer,
      date: "2026-12-12",
      kind: "delivery",
    });
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    const delayed = await runtime.queue("delivery-hot").getJob(job.id ?? "");
    expect(delayed?.attemptsMade).toBe(0);
    expect(await runtime.redis.xlen(stream)).toBe(0);
  });
});

const r2Ready = Boolean(process.env.R2_ENDPOINT && process.env.R2_BUCKET_RAW && redisUrl);
const databaseUrl = process.env.TEST_DATABASE_URL;
const describeStack = r2Ready && databaseUrl ? describe : describe.skip;

describeStack("Google puller with Redis, the R2 emulator and Postgres", () => {
  const externalId = `98${String(randomInt(10_000_000, 99_999_999))}`;
  let pool: Pool;
  let credentialId = "";
  let adAccountId = "";

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const credential = await pool.query<{ id: string }>(
      `INSERT INTO credentials (platform_code, kind, secret_enc) VALUES ('google', 'service_account', 'enc:ok')
       RETURNING id::text AS id`,
    );
    credentialId = credential.rows[0]?.id ?? "";
    const account = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked, credential_id)
       VALUES ('google', $1, 'ING-004 e2e', 'USD', 'Asia/Ho_Chi_Minh', true, $2::uuid) RETURNING id::text AS id`,
      [externalId, credentialId],
    );
    adAccountId = account.rows[0]?.id ?? "";
  });

  afterAll(async () => {
    await pool.query("DELETE FROM ingestion_watermarks WHERE ad_account_id = $1::uuid", [adAccountId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1::uuid", [adAccountId]);
    await pool.query("DELETE FROM credentials WHERE id = $1::uuid", [credentialId]);
    await pool.end();
  });

  it("stores the raw payload in the R2 bucket, announces it on the stream and leaves pending watermarks", async () => {
    const stream = uniqueName("ingest.raw.google.e2e");
    const runtime = createWorkerRuntime({
      source: { ...process.env, REDIS_URL: redisUrl ?? "" },
      queuePrefix: uniqueName("bull-google-e2e"),
      streamName: stream,
      backoffBaseMs: 5,
    });
    const store = new PgGoogleStore(sqlClientOf(pool));
    const google = fakeGoogle({ ads: twoPages });
    runtime.startQueueWorker("delivery-hot", {
      pull: {
        google: createGooglePullHandler({
          accounts: store,
          watermarks: store,
          secrets: readableSecrets,
          fetch: google.fetch,
          now: () => nowMs,
        }),
      },
    });
    const job = await runtime
      .queue("delivery-hot")
      .add("pull", { platform: "google", accountId: externalId, date: "2026-12-12", kind: "delivery" });
    await waitFor(async () => (["completed", "failed"].includes(await job.getState()) ? true : undefined), {
      timeoutMs: 20_000,
    });
    expect(await job.getState()).toBe("completed");

    const entries = await runtime.redis.xrange(stream, "-", "+");
    expect(entries).toHaveLength(1);
    const message = IngestRaw.parse(JSON.parse(entries[0]?.[1][1] ?? "null"));
    expect(message).toMatchObject({ source: "google", account_id: externalId, kind: "delivery" });
    expect(message.hours).toHaveLength(20);

    const reader = new S3Client({
      endpoint: process.env.R2_ENDPOINT ?? "",
      region: process.env.R2_REGION ?? "us-east-1",
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
      },
    });
    const object = await reader.send(
      new GetObjectCommand({ Bucket: process.env.R2_BUCKET_RAW ?? "", Key: message.r2_key }),
    );
    const bytes = await object.Body?.transformToByteArray();
    const payload = JSON.parse(zstdDecompressSync(bytes ?? new Uint8Array()).toString("utf8")) as {
      results: unknown[];
    };
    expect(payload.results).toEqual(fixture.results);
    reader.destroy();

    const marks = await pool.query<{ hour: number; status: string }>(
      `SELECT reporting_hour AS hour, status FROM ingestion_watermarks
       WHERE ad_account_id = $1::uuid AND kind = 'delivery' ORDER BY reporting_hour`,
      [adAccountId],
    );
    expect(marks.rows).toHaveLength(20);
    expect(marks.rows.every((row) => row.status === "pending")).toBe(true);
    await runtime.redis.del(stream);
    await runtime.close();
  });

  it("flags the credential row as error in Postgres after a token error and stops the next job", async () => {
    const stream = uniqueName("ingest.raw.google.e2e");
    const runtime = createWorkerRuntime({
      source: { ...process.env, REDIS_URL: redisUrl ?? "" },
      queuePrefix: uniqueName("bull-google-e2e"),
      streamName: stream,
      backoffBaseMs: 5,
    });
    const store = new PgGoogleStore(sqlClientOf(pool));
    const google = fakeGoogle({ ads: twoPages, token: () => jsonResponse(400, { error: "invalid_grant" }) });
    runtime.startQueueWorker("delivery-hot", {
      pull: {
        google: createGooglePullHandler({
          accounts: store,
          watermarks: store,
          secrets: readableSecrets,
          fetch: google.fetch,
          now: () => nowMs,
        }),
      },
    });
    const queue = runtime.queue("delivery-hot");
    const first = await queue.add("pull", {
      platform: "google",
      accountId: externalId,
      date: "2026-12-11",
      kind: "delivery",
    });
    await waitFor(async () => ((await first.getState()) === "failed" ? true : undefined), { timeoutMs: 20_000 });
    const status = await pool.query<{ status: string; meta: Record<string, unknown> }>(
      "SELECT status, meta FROM credentials WHERE id = $1::uuid",
      [credentialId],
    );
    expect(status.rows[0]).toEqual({ status: "error", meta: { last_error_code: "GOOGLE_KEY_REJECTED" } });

    const tokenCalls = google.tokenCalls();
    const second = await queue.add("pull", {
      platform: "google",
      accountId: externalId,
      date: "2026-12-10",
      kind: "delivery",
    });
    await waitFor(async () => ((await second.getState()) === "failed" ? true : undefined), { timeoutMs: 20_000 });
    expect(google.tokenCalls()).toBe(tokenCalls);
    expect(google.adsCalls).toHaveLength(0);
    expect(await runtime.redis.xlen(stream)).toBe(0);
    await runtime.close();
  });
});
