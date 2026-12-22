import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { IngestRaw } from "./contract";
import { MemoryObjectStore } from "./testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "./testing/redis-test-kit";
import { createWorkerRuntime } from "./worker-runtime";

import type { PullHandler } from "./pull-processor";

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

describe("createWorkerRuntime", () => {
  it("fails fast when an R2 setting is missing", () => {
    expect(() => createWorkerRuntime({ source: { REDIS_URL: "redis://localhost:6379" } })).toThrow(/R2_ENDPOINT/);
  });
});

describeRedis("worker runtime end to end", () => {
  it("runs a pull job through lock, rate limit, raw store and the ingest.raw stream", async () => {
    const objects = new MemoryObjectStore();
    const prefix = uniqueName("bull-rt");
    const stream = uniqueName("ingest.raw.test");
    const runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: objects,
      queuePrefix: prefix,
      streamName: stream,
      backoffBaseMs: 5,
    });
    const handler: PullHandler<number> = async (data, context) => {
      await context.takeToken();
      const result = await context.ingest({
        source: "meta",
        accountId: data.accountId,
        kind: "delivery",
        reportingDate: data.date,
        hours: [1],
        hourlyUnavailable: false,
        fxProvisional: false,
        payload: '{"rows":[1]}',
      });
      return result.status === "published" ? 1 : 0;
    };
    runtime.startPullWorker("delivery-hot", handler);
    const job = await runtime.queue("delivery-hot").add("pull", {
      platform: "meta",
      accountId: uniqueName("act_rt"),
      date: "2026-12-12",
      kind: "delivery",
    });
    await waitFor(async () => ((await job.getState()) === "completed" ? true : undefined));
    expect(await runtime.redis.xlen(stream)).toBe(1);
    expect(objects.puts).toBe(1);
    await runtime.redis.del(stream);
    await runtime.close();
  });
});

describeRedis("worker runtime pull budgets", () => {
  it("runs backfill with one job at a time and the hot tier with the configured concurrency", async () => {
    const runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-budget"),
      streamName: uniqueName("ingest.raw.test"),
      concurrency: 6,
    });
    const handler: PullHandler<null> = () => Promise.resolve(null);
    expect(runtime.startPullWorker("backfill", handler).concurrency).toBe(1);
    expect(runtime.startPullWorker("delivery-hot", handler).concurrency).toBe(6);
    await runtime.close();
  });

  it("takes the hot tier concurrency from WORKER_CONCURRENCY when none is passed", async () => {
    const runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "", WORKER_CONCURRENCY: "24" },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-budget"),
      streamName: uniqueName("ingest.raw.test"),
    });
    const handler: PullHandler<null> = () => Promise.resolve(null);
    expect(runtime.startPullWorker("delivery-hot", handler).concurrency).toBe(24);
    await runtime.close();
  });
});

const r2Ready = Boolean(process.env.R2_ENDPOINT && process.env.R2_BUCKET_RAW && redisUrl);
const describeStack = r2Ready ? describe : describe.skip;

describeStack("worker runtime with Redis and the R2 emulator", () => {
  it("stores the raw payload in the bucket named by R2_BUCKET_RAW and announces it on the stream", async () => {
    const stream = uniqueName("ingest.raw.test");
    const account = uniqueName("act_r2");
    const runtime = createWorkerRuntime({
      source: { ...process.env, REDIS_URL: redisUrl ?? "" },
      queuePrefix: uniqueName("bull-r2"),
      streamName: stream,
      backoffBaseMs: 5,
    });
    const payload = JSON.stringify({ rows: [{ ad_id: "1", spend: "10.25" }], at: Date.now() });
    runtime.startPullWorker("delivery-hot", async (data, context) => {
      await context.takeToken();
      return context.ingest({
        source: "meta",
        accountId: data.accountId,
        kind: "delivery",
        reportingDate: data.date,
        hours: [3],
        hourlyUnavailable: false,
        fxProvisional: false,
        payload,
      });
    });
    const job = await runtime
      .queue("delivery-hot")
      .add("pull", { platform: "meta", accountId: account, date: "2026-12-12", kind: "delivery" });
    await waitFor(async () => ((await job.getState()) === "completed" ? true : undefined));
    const entries = await runtime.redis.xrange(stream, "-", "+");
    expect(entries).toHaveLength(1);
    const message = IngestRaw.parse(JSON.parse(entries[0]?.[1][1] ?? "null"));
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
    expect(zstdDecompressSync(bytes ?? new Uint8Array()).toString("utf8")).toBe(payload);
    expect(createHash("sha256").update(payload).digest("hex")).toBe(message.sha256);
    reader.destroy();
    await runtime.redis.del(stream);
    await runtime.close();
  });
});
