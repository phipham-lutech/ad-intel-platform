import { DeadLetterQueue } from "./dead-letter";
import { IngestPipeline } from "./ingest-pipeline";
import { IngestPublisher } from "./ingest-publisher";
import { PullLock, pullLockKey } from "./pull-lock";
import { RateLimitedError, createPullProcessor, type PullHandler, type PullOutcome } from "./pull-processor";
import { QueueRegistry, type QueueName } from "./queue-registry";
import { RawStore } from "./raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "./testing/memory-stores";
import { connectTestRedis, describeRedis, sleep, uniqueName, waitFor } from "./testing/redis-test-kit";
import { TokenBucketLimiter, type BucketConfig } from "./token-bucket";

import type { Redis } from "ioredis";

const QUEUE: QueueName = "delivery-hot";

describeRedis("pull processor on BullMQ", () => {
  let redis: Redis;
  let registry: QueueRegistry;
  let deadLetters: DeadLetterQueue;
  let stream: string;
  let bucket: BucketConfig;
  let limiter: TokenBucketLimiter;
  let ingest: IngestPipeline;
  let objects: MemoryObjectStore;

  beforeEach(() => {
    redis = connectTestRedis();
    const prefix = uniqueName("bull-proc");
    registry = new QueueRegistry(redis, { prefix, backoffBaseMs: 5 });
    deadLetters = new DeadLetterQueue(redis, { prefix });
    stream = uniqueName("ingest.raw.test");
    bucket = { capacity: 100, refillPerSecond: 100 };
    limiter = new TokenBucketLimiter(redis, { default: bucket });
    objects = new MemoryObjectStore();
    ingest = new IngestPipeline(new RawStore(objects, new MemoryDigestIndex()), new IngestPublisher(redis, stream));
  });

  afterEach(async () => {
    await registry.close();
    await deadLetters.close();
    await redis.del(stream);
    redis.disconnect();
  });

  function data(accountId: string, overrides: Record<string, string> = {}): Record<string, string> {
    return { platform: "meta", accountId, date: "2026-12-12", kind: "delivery", ...overrides };
  }

  function start<R>(handler: PullHandler<R>, options: { lockTtlMs?: number; maxRateLimitDelays?: number } = {}) {
    const lock = new PullLock(redis, { ttlMs: options.lockTtlMs ?? 5_000 });
    const processor = createPullProcessor<R>(
      {
        lock,
        limiter,
        ingest,
        random: () => 0,
        ...(options.maxRateLimitDelays === undefined ? {} : { maxRateLimitDelays: options.maxRateLimitDelays }),
      },
      handler,
    );
    const worker = registry.worker(QUEUE, processor, { concurrency: 1 });
    deadLetters.attach(worker);
    return worker;
  }

  async function settle(count: number): Promise<void> {
    await waitFor(async () => {
      const counts = await registry.queue(QUEUE).getJobCounts("completed", "failed");
      return (counts.completed ?? 0) + (counts.failed ?? 0) >= count ? true : undefined;
    });
  }

  it("runs the handler once when two workers receive the same pull job", async () => {
    const account = uniqueName("act");
    let runs = 0;
    const handler: PullHandler<string> = async () => {
      runs += 1;
      await sleep(300);
      return "pulled";
    };
    start(handler);
    start(handler);
    const queue = registry.queue(QUEUE);
    await Promise.all([queue.add("pull", data(account)), queue.add("pull", data(account))]);
    await settle(2);
    expect(runs).toBe(1);
    const jobs = await queue.getJobs(["completed"]);
    const outcomes = jobs.map((job) => (job.returnvalue as PullOutcome<string>).status).sort();
    expect(outcomes).toEqual(["done", "skipped"]);
    expect(
      await redis.exists(pullLockKey({ platform: "meta", accountId: account, date: "2026-12-12", kind: "delivery" })),
    ).toBe(0);
  });

  it("lets jobs of different accounts, dates and kinds run side by side", async () => {
    let runs = 0;
    start(async () => {
      runs += 1;
      await sleep(100);
    });
    start(async () => {
      runs += 1;
      await sleep(100);
    });
    const queue = registry.queue(QUEUE);
    const account = uniqueName("act");
    await Promise.all([
      queue.add("pull", data(account)),
      queue.add("pull", data(account, { date: "2026-12-11" })),
      queue.add("pull", data(account, { kind: "structure" })),
      queue.add("pull", data(uniqueName("act"))),
    ]);
    await settle(4);
    expect(runs).toBe(4);
  });

  it("delays a job on a platform 429 without counting an attempt, even many times in a row", async () => {
    const account = uniqueName("act");
    let calls = 0;
    start(() => {
      calls += 1;
      if (calls <= 7) {
        return Promise.reject(new RateLimitedError(20));
      }
      return Promise.resolve("finally");
    });
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    const delayed = await queue.getJob(job.id ?? "");
    expect(delayed?.attemptsMade).toBe(0);
    expect(delayed?.failedReason).toBeFalsy();
    await settle(1);
    const done = await queue.getJob(job.id ?? "");
    expect(calls).toBe(8);
    expect(await done?.getState()).toBe("completed");
    expect(await deadLetters.queue.getJobCounts("waiting")).toEqual({ waiting: 0 });
  });

  it("puts the account on cooldown after a platform 429 so other jobs of it wait", async () => {
    const account = uniqueName("act");
    let calls = 0;
    start(async (_data, ctx) => {
      calls += 1;
      if (calls === 1) {
        throw new RateLimitedError(400);
      }
      await ctx.takeToken();
      return "ok";
    });
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    const refused = await limiter.consume("meta", account);
    expect(refused.allowed).toBe(false);
    const delayed = await queue.getJob(job.id ?? "");
    expect(delayed?.delay).toBeGreaterThanOrEqual(300);
  });

  it("delays a job when the account token bucket is empty, using the refill time as the delay", async () => {
    const account = uniqueName("act");
    limiter = new TokenBucketLimiter(redis, { default: { capacity: 1, refillPerSecond: 2 } });
    let pages = 0;
    start(async (_data, ctx) => {
      await ctx.takeToken();
      pages += 1;
      await ctx.takeToken();
      pages += 1;
      return pages;
    });
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    const delayed = await queue.getJob(job.id ?? "");
    expect(delayed?.attemptsMade).toBe(0);
    expect(delayed?.delay).toBeGreaterThan(0);
    expect(delayed?.delay).toBeLessThanOrEqual(600);
  });

  it("stops delaying after too many rate limit delays and sends the job to the dead letter queue", async () => {
    const account = uniqueName("act");
    let calls = 0;
    start(
      () => {
        calls += 1;
        return Promise.reject(new RateLimitedError(5));
      },
      { maxRateLimitDelays: 3 },
    );
    const queue = registry.queue(QUEUE);
    await queue.add("pull", data(account));
    await settle(1);
    expect(calls).toBe(4);
    const failed = await queue.getJobs(["failed"]);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.failedReason).toMatch(/rate limit/i);
    await waitFor(async () => ((await deadLetters.queue.getJobCounts("waiting")).waiting === 1 ? true : undefined));
  });

  it("retries a failing job at most five times then moves it to the dead letter queue", async () => {
    const account = uniqueName("act");
    let calls = 0;
    start(() => {
      calls += 1;
      return Promise.reject(new Error("upstream exploded"));
    });
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await settle(1);
    expect(calls).toBe(5);
    expect((await queue.getJob(job.id ?? ""))?.attemptsMade).toBe(5);
    const entries = await waitFor(async () => {
      const waiting = await deadLetters.queue.getJobs(["waiting"]);
      return waiting.length === 1 ? waiting : undefined;
    });
    expect(entries[0]?.data).toMatchObject({
      queue: QUEUE,
      jobId: job.id,
      attemptsMade: 5,
      failedReason: "upstream exploded",
      data: data(account),
    });
  });

  it("releases the lock between retries so the next attempt can run", async () => {
    const account = uniqueName("act");
    let calls = 0;
    start(() => {
      calls += 1;
      if (calls < 3) {
        return Promise.reject(new Error("blip"));
      }
      return Promise.resolve("ok");
    });
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await settle(1);
    expect(calls).toBe(3);
    expect(await (await queue.getJob(job.id ?? ""))?.getState()).toBe("completed");
    expect(await deadLetters.queue.getJobCounts("waiting")).toEqual({ waiting: 0 });
  });

  it("sends a job with invalid data straight to the dead letter queue without running the handler", async () => {
    let calls = 0;
    start(() => {
      calls += 1;
      return Promise.resolve();
    });
    const queue = registry.queue(QUEUE);
    await queue.add("pull", { platform: "meta" });
    await settle(1);
    expect(calls).toBe(0);
    expect((await queue.getJobs(["failed"]))[0]?.attemptsMade).toBe(1);
    await waitFor(async () => ((await deadLetters.queue.getJobCounts("waiting")).waiting === 1 ? true : undefined));
  });

  it("ingests the same payload for two jobs but publishes ingest.raw only once", async () => {
    const account = uniqueName("act");
    const handler: PullHandler<string> = async (job, ctx) => {
      const result = await ctx.ingest({
        source: "meta",
        accountId: job.accountId,
        kind: "delivery",
        reportingDate: job.date,
        hours: [22, 23],
        hourlyUnavailable: false,
        fxProvisional: false,
        payload: '{"rows":[1,2,3]}',
      });
      return result.status;
    };
    start(handler);
    const queue = registry.queue(QUEUE);
    await queue.add("pull", data(account));
    await settle(1);
    await queue.add("pull", data(account));
    await settle(2);
    const statuses = (await queue.getJobs(["completed"])).map((job) => (job.returnvalue as PullOutcome<string>).status);
    expect(statuses).toEqual(["done", "done"]);
    expect(await redis.xlen(stream)).toBe(1);
    expect(objects.puts).toBe(1);
  });
});
