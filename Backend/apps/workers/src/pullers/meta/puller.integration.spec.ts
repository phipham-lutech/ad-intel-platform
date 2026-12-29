import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { createMetaPullHandler } from "./handler";
import { CREDENTIAL, chunk, fakeGraph, goldenInsights, graphClient, type EdgeReply } from "./testing/fake-graph";
import {
  MemoryAccountDirectory,
  MemoryCredentialSource,
  MemoryFxLookup,
  MemoryWatermarkStore,
} from "./testing/memory-ports";
import { IngestRaw } from "../../runtime/contract";
import { MemoryObjectStore } from "../../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../../runtime/testing/redis-test-kit";
import { createWorkerRuntime, type WorkerRuntime } from "../../runtime/worker-runtime";

import type { MetaAdAccount, MetaCredentialLookup } from "./ports";

const QUEUE = "delivery-hot";
const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

function accountFor(externalId: string, credentialId: string): MetaAdAccount {
  return {
    id: "00000000-0000-4000-8000-000000000021",
    externalId,
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    isTracked: true,
    credentialId,
  };
}

interface Stack {
  runtime: WorkerRuntime;
  stream: string;
  credentials: MemoryCredentialSource;
  watermarks: MemoryWatermarkStore;
  graphCalls: () => number;
  objects: MemoryObjectStore | null;
  accountId: string;
}

function start(edges: Record<string, EdgeReply>, options: { realR2?: boolean } = {}): Stack {
  const stream = uniqueName("ingest.raw.test");
  const accountId = uniqueName("act_it");
  const objects = options.realR2 ? null : new MemoryObjectStore();
  const runtime = createWorkerRuntime({
    source: options.realR2 ? { ...process.env, REDIS_URL: redisUrl ?? "" } : { ...baseEnv, REDIS_URL: redisUrl ?? "" },
    ...(objects ? { objectStore: objects } : {}),
    queuePrefix: uniqueName("bull-meta"),
    streamName: stream,
    backoffBaseMs: 5,
    rateLimits: { default: { capacity: 100, refillPerSecond: 100 } },
  });
  const graph = fakeGraph(edges);
  const credentials = new MemoryCredentialSource(
    new Map<string, MetaCredentialLookup>([
      ["cred-it", { status: "active", credential: CREDENTIAL, secretEnc: "enc" }],
    ]),
  );
  const watermarks = new MemoryWatermarkStore();
  const handler = createMetaPullHandler({
    graph: graphClient(graph),
    accounts: new MemoryAccountDirectory([accountFor(accountId, "cred-it")]),
    credentials,
    watermarks,
    fx: new MemoryFxLookup(),
    now: () => new Date("2026-12-13T05:00:00.000Z"),
  });
  runtime.startQueueWorker(QUEUE, { pull: { meta: handler } });
  return { runtime, stream, credentials, watermarks, graphCalls: () => graph.calls.length, objects, accountId };
}

async function enqueue(stack: Stack, overrides: Record<string, unknown> = {}) {
  return stack.runtime
    .queue(QUEUE)
    .add("pull", { platform: "meta", accountId: stack.accountId, date: "2026-12-12", kind: "delivery", ...overrides });
}

async function finish(stack: Stack): Promise<void> {
  await stack.runtime.redis.del(stack.stream);
  await stack.runtime.close();
}

describeRedis("meta puller on BullMQ with a faked Graph API", () => {
  it("pulls every page of the fixture, stores one raw payload and announces it on the stream", async () => {
    const stack = start({ insights: chunk(goldenInsights().data, 1) });
    const job = await enqueue(stack);
    await waitFor(async () => ((await job.getState()) === "completed" ? true : undefined));

    expect(stack.graphCalls()).toBe(4);
    const entries = await stack.runtime.redis.xrange(stack.stream, "-", "+");
    expect(entries).toHaveLength(1);
    const message = IngestRaw.parse(JSON.parse(entries[0]?.[1][1] ?? "null"));
    expect(message).toMatchObject({ source: "meta", account_id: stack.accountId, kind: "delivery" });
    const stored = stack.objects?.objects.get(message.r2_key);
    expect(stored).toBeDefined();
    const payload = zstdDecompressSync(Buffer.from(stored?.body ?? new Uint8Array())).toString("utf8");
    expect((JSON.parse(payload) as { data: unknown[] }).data).toHaveLength(4);
    expect(createHash("sha256").update(payload).digest("hex")).toBe(message.sha256);
    expect(stack.watermarks.pending).toHaveLength(1);
    await finish(stack);
  });

  it("publishes nothing the second time when Meta returns the same data", async () => {
    const stack = start({ insights: chunk(goldenInsights().data, 2) });
    const first = await enqueue(stack);
    await waitFor(async () => ((await first.getState()) === "completed" ? true : undefined));
    const second = await enqueue(stack);
    await waitFor(async () => ((await second.getState()) === "completed" ? true : undefined));
    expect(await stack.runtime.redis.xlen(stack.stream)).toBe(1);
    expect(stack.objects?.puts).toBe(1);
    await finish(stack);
  });

  it("delays the job on a quota error without spending an attempt or publishing", async () => {
    const stack = start({
      insights: {
        status: 400,
        body: { error: { message: "Too many calls", code: 80000 } },
        headers: {
          "x-business-use-case-usage": JSON.stringify({
            "9900000011001": [{ call_count: 100, estimated_time_to_regain_access: 10 }],
          }),
        },
      },
    });
    const job = await enqueue(stack);
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    const fresh = await stack.runtime.queue(QUEUE).getJob(job.id ?? "");
    expect(fresh?.attemptsMade).toBe(0);
    expect(await stack.runtime.redis.xlen(stack.stream)).toBe(0);
    expect(stack.credentials.failures).toHaveLength(0);
    await finish(stack);
  });

  it("fails the job without retry on a token error, marks the credential and stops the account", async () => {
    const stack = start({
      insights: { status: 400, body: { error: { message: "Invalid OAuth access token", code: 190 } } },
    });
    const job = await enqueue(stack);
    await waitFor(async () => ((await job.getState()) === "failed" ? true : undefined));
    const failed = await stack.runtime.queue(QUEUE).getJob(job.id ?? "");
    expect(failed?.attemptsMade).toBe(1);
    expect(stack.credentials.failures).toHaveLength(1);

    const calls = stack.graphCalls();
    const later = await enqueue(stack, { date: "2026-12-11" });
    await waitFor(async () => ((await later.getState()) === "completed" ? true : undefined));
    expect(stack.graphCalls()).toBe(calls);
    expect(await stack.runtime.redis.xlen(stack.stream)).toBe(0);
    const dead = await stack.runtime.deadLetters.queue.getJobs(["waiting", "delayed", "completed"]);
    expect(dead.some((entry) => entry.data.jobId === job.id)).toBe(true);
    await finish(stack);
  });
});

const r2Ready = Boolean(process.env.R2_ENDPOINT && process.env.R2_BUCKET_RAW && redisUrl);
const describeStack = r2Ready ? describe : describe.skip;

describeStack("meta puller with Redis and the R2 emulator", () => {
  it("puts the raw payload in the bucket named by R2_BUCKET_RAW and announces it on the stream", async () => {
    const stack = start({ insights: chunk(goldenInsights().data, 1) }, { realR2: true });
    const job = await enqueue(stack);
    await waitFor(async () => ((await job.getState()) === "completed" ? true : undefined), { timeoutMs: 20_000 });
    const entries = await stack.runtime.redis.xrange(stack.stream, "-", "+");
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
    const text = zstdDecompressSync(bytes ?? new Uint8Array()).toString("utf8");
    expect(createHash("sha256").update(text).digest("hex")).toBe(message.sha256);
    expect((JSON.parse(text) as { data: unknown[] }).data).toEqual(goldenInsights().data);
    reader.destroy();
    await finish(stack);
  });
});
