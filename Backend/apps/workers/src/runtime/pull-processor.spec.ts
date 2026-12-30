import { BacklogGate } from "./backlog-gate";
import { DeadLetterQueue } from "./dead-letter";
import { IngestPipeline } from "./ingest-pipeline";
import { IngestPublisher } from "./ingest-publisher";
import { PullLock, pullLockKey } from "./pull-lock";
import {
  RateLimitedError,
  blockAfterRefusal,
  createPullProcessor,
  type PullHandler,
  type PullOutcome,
  type PutOffPull,
} from "./pull-processor";
import { QueueRegistry, type QueueName } from "./queue-registry";
import { RawStore } from "./raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "./testing/memory-stores";
import { connectTestRedis, describeRedis, sleep, uniqueName, waitFor } from "./testing/redis-test-kit";
import { TokenBucketLimiter, type BucketConfig } from "./token-bucket";
import { reportingDateOf } from "../scheduler/reporting-time";

import type { Redis } from "ioredis";

const QUEUE: QueueName = "delivery-hot";
const HOT_NOW = Date.UTC(2026, 11, 12, 10);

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

  interface StartOptions {
    lockTtlMs?: number;
    maxRateLimitDelays?: number;
    maxBucketWaitMs?: number;
    bucketReserveRatio?: number;
    forcedLockWaitMs?: number;
    backlog?: BacklogGate;
    putOff?: (pull: PutOffPull) => Promise<void>;
  }

  function start<R>(handler: PullHandler<R>, options: StartOptions = {}) {
    const lock = new PullLock(redis, { ttlMs: options.lockTtlMs ?? 5_000 });
    const processor = createPullProcessor<R>(
      {
        lock,
        limiter,
        ingest,
        random: () => 0,
        ...(options.backlog === undefined ? {} : { backlog: { gate: options.backlog, now: () => HOT_NOW } }),
        ...(options.forcedLockWaitMs === undefined ? {} : { forcedLockWaitMs: options.forcedLockWaitMs }),
        ...(options.putOff === undefined ? {} : { rateLimited: { putOff: options.putOff } }),
        ...(options.maxRateLimitDelays === undefined ? {} : { maxRateLimitDelays: options.maxRateLimitDelays }),
        ...(options.maxBucketWaitMs === undefined ? {} : { maxBucketWaitMs: options.maxBucketWaitMs }),
        ...(options.bucketReserveRatio === undefined ? {} : { bucketReserveRatio: options.bucketReserveRatio }),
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

  it("makes a forced pull wait for the running one instead of skipping it", async () => {
    const account = uniqueName("act");
    const hours: unknown[] = [];
    const putOffs: PutOffPull[] = [];
    const handler: PullHandler<void> = async (job) => {
      hours.push(job.hours);
      await sleep(200);
    };
    const options: StartOptions = {
      forcedLockWaitMs: 50,
      putOff: (pull) => {
        putOffs.push(pull);
        return Promise.resolve();
      },
    };
    start(handler, options);
    start(handler, options);
    const queue = registry.queue(QUEUE);
    await queue.add("pull", { ...data(account), hours: [1] });
    await waitFor(() => (hours.length === 1 ? true : undefined));
    await queue.add("pull", { ...data(account), hours: [2], force: true });
    await settle(2);
    expect(hours).toEqual([[1], [2]]);
    // Waiting for a lock is not a rate limit, so the account is not reported as limited.
    expect(putOffs).toEqual([]);
  });

  it("skips a forced pull when the lock stays taken", async () => {
    const account = uniqueName("act");
    let runs = 0;
    const handler: PullHandler<void> = async () => {
      runs += 1;
      await sleep(400);
    };
    start(handler, { forcedLockWaitMs: 5, maxRateLimitDelays: 2 });
    start(handler, { forcedLockWaitMs: 5, maxRateLimitDelays: 2 });
    const queue = registry.queue(QUEUE);
    await queue.add("pull", data(account));
    await waitFor(() => (runs === 1 ? true : undefined));
    const forced = await queue.add("pull", { ...data(account), force: true });
    await settle(2);
    expect(runs).toBe(1);
    expect((await queue.getJob(forced.id ?? ""))?.returnvalue).toEqual({ status: "skipped", reason: "locked" });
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

  it("reports until when a rate limited pull waits, but not a wait for its own lock", async () => {
    const waits: PutOffPull[] = [];
    const putOff = (pull: PutOffPull): Promise<void> => {
      waits.push(pull);
      return Promise.resolve();
    };
    const origins = ["platform", "bucket", "lock"] as const;
    let calls = 0;
    start(
      () => {
        const origin = origins[calls];
        calls += 1;
        return origin === undefined ? Promise.resolve("ok") : Promise.reject(new RateLimitedError(50, origin));
      },
      { putOff },
    );
    const account = uniqueName("act");
    const before = Date.now();
    await registry.queue(QUEUE).add("pull", data(account));
    await settle(1);
    expect(calls).toBe(4);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toMatchObject({ platform: "meta", accountId: account, date: "2026-12-12", kind: "delivery" });
    expect(waits[0]?.until.getTime()).toBeGreaterThanOrEqual(before + 50);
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

  it("holds the other accounts of a spent quota group back without another platform call", async () => {
    const [first, second] = [uniqueName("act"), uniqueName("act")];
    const quotaGroup = uniqueName("project");
    const waits: PutOffPull[] = [];
    let platformCalls = 0;
    start(
      async (_data, ctx) => {
        await ctx.takeToken(1, { group: quotaGroup, operations: 1 });
        platformCalls += 1;
        throw new RateLimitedError(60_000, "platform", { quotaGroup });
      },
      {
        putOff: (pull) => {
          waits.push(pull);
          return Promise.resolve();
        },
      },
    );
    const queue = registry.queue(QUEUE);
    await queue.add("pull", data(first));
    await waitFor(() => Promise.resolve(waits.length === 1 ? true : undefined));
    const job = await queue.add("pull", data(second));
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    expect(platformCalls).toBe(1);
    expect(waits.map((wait) => wait.accountId)).toEqual([first, second]);
    expect((await limiter.consume("meta", first)).allowed).toBe(true);
  });

  it("keeps older days waiting after a spent daily quota, unreported, while today goes on", async () => {
    const quota = { group: uniqueName("project"), operations: 1 };
    const today = reportingDateOf(Date.now());
    const waits: PutOffPull[] = [];
    const calls: string[] = [];
    await blockAfterRefusal(
      limiter,
      "meta",
      uniqueName("act"),
      new RateLimitedError(1, "platform", { quotaGroup: quota.group, dailyQuota: true }),
    );
    await sleep(20);
    start(
      async ({ date, kind }, ctx) => {
        await ctx.takeToken(1, quota);
        calls.push(`${kind} ${date}`);
        return "ok";
      },
      {
        bucketReserveRatio: 0.3,
        putOff: (pull) => {
          waits.push(pull);
          return Promise.resolve();
        },
      },
    );
    const queue = registry.queue(QUEUE);
    const older = await queue.add("pull", data(uniqueName("act")));
    const structure = await queue.add("pull", data(uniqueName("act"), { date: today, kind: "structure" }));
    await queue.add("pull", data(uniqueName("act"), { date: today, kind: "delivery_country" }));
    await settle(1);
    expect(calls).toEqual([`delivery_country ${today}`]);
    expect([await older.getState(), await structure.getState()]).toEqual(["delayed", "delayed"]);
    expect(waits).toEqual([]);
  });

  it("waits in process for bucket refills so a pull needing more calls than the capacity completes", async () => {
    const account = uniqueName("act");
    limiter = new TokenBucketLimiter(redis, { default: { capacity: 3, refillPerSecond: 50 } });
    let runs = 0;
    let pages = 0;
    start(
      async (_data, ctx) => {
        runs += 1;
        for (let page = 0; page < 10; page += 1) {
          await ctx.takeToken();
          pages += 1;
        }
        return pages;
      },
      { maxRateLimitDelays: 2 },
    );
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await settle(1);
    const done = await queue.getJob(job.id ?? "");
    expect(await done?.getState()).toBe("completed");
    expect(runs).toBe(1);
    expect(pages).toBe(10);
    expect(done?.data).not.toHaveProperty("rateLimitDelays");
  });

  it("completes when several jobs of one account share a small bucket", async () => {
    const account = uniqueName("act");
    limiter = new TokenBucketLimiter(redis, { default: { capacity: 2, refillPerSecond: 40 } });
    let calls = 0;
    const handler: PullHandler<number> = async (_data, ctx) => {
      for (let page = 0; page < 6; page += 1) {
        await ctx.takeToken();
        calls += 1;
      }
      return calls;
    };
    start(handler);
    start(handler);
    const queue = registry.queue(QUEUE);
    await Promise.all(
      ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"].map((date) =>
        queue.add("pull", data(account, { date })),
      ),
    );
    await settle(4);
    expect(await queue.getJobCounts("completed", "failed")).toEqual({ completed: 4, failed: 0 });
    expect(calls).toBe(24);
  });

  it("delays the job instead of sleeping when the refill wait is longer than the in-process cap", async () => {
    const account = uniqueName("act");
    limiter = new TokenBucketLimiter(redis, { default: { capacity: 1, refillPerSecond: 2 } });
    start(
      async (_data, ctx) => {
        await ctx.takeToken();
        await ctx.takeToken();
        return "ok";
      },
      { maxBucketWaitMs: 100 },
    );
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    const delayed = await queue.getJob(job.id ?? "");
    expect(delayed?.attemptsMade).toBe(0);
    expect(delayed?.delay).toBeGreaterThan(0);
    expect(delayed?.delay).toBeLessThanOrEqual(600);
  });

  it("leaves the reserved share of the bucket to other callers when it runs with a reserve", async () => {
    const account = uniqueName("act");
    limiter = new TokenBucketLimiter(redis, { default: { capacity: 4, refillPerSecond: 0.01 } });
    let pages = 0;
    start(
      async (_data, ctx) => {
        for (let page = 0; page < 4; page += 1) {
          await ctx.takeToken();
          pages += 1;
        }
        return pages;
      },
      { bucketReserveRatio: 0.5 },
    );
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    expect(pages).toBe(2);
    expect((await limiter.consume("meta", account)).allowed).toBe(true);
    expect((await limiter.consume("meta", account)).allowed).toBe(true);
  });

  it("delays, rather than skips, a redelivered copy of a job whose earlier run still holds the lock", async () => {
    const account = uniqueName("act");
    const key = pullLockKey({ platform: "meta", accountId: account, date: "2026-12-12", kind: "delivery" });
    let runs = 0;
    start(() => {
      runs += 1;
      return Promise.resolve("pulled");
    });
    const queue = registry.queue(QUEUE);
    const jobId = uniqueName("job");
    await redis.set(key, `${jobId}:stale-run`, "PX", 300);
    const job = await queue.add("pull", data(account), { jobId });
    await waitFor(async () => ((await job.getState()) === "delayed" ? true : undefined));
    expect(runs).toBe(0);
    await settle(1);
    const done = await queue.getJob(jobId);
    expect(runs).toBe(1);
    expect((done?.returnvalue as PullOutcome<string>).status).toBe("done");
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
    await queue.add("pull", { ...data(account), force: true });
    await settle(3);
    expect(await redis.xlen(stream)).toBe(2);
  });

  it("refuses to ingest for another account or source than the job and dead-letters the job", async () => {
    const account = uniqueName("act");
    start((job, ctx) =>
      ctx.ingest({
        source: "google",
        accountId: job.accountId,
        kind: "delivery",
        reportingDate: job.date,
        hours: [1],
        hourlyUnavailable: false,
        fxProvisional: false,
        payload: '{"rows":[1]}',
      }),
    );
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account));
    await settle(1);
    const failed = await queue.getJob(job.id ?? "");
    expect(failed?.attemptsMade).toBe(1);
    expect(failed?.failedReason).toMatch(/cannot ingest google/);
    expect(objects.puts).toBe(0);
    expect(await redis.xlen(stream)).toBe(0);
  });

  it("lets a job that names its accounts ingest for each of them and for nothing else", async () => {
    const group = uniqueName("apps");
    const members = [uniqueName("tok"), uniqueName("tok")];
    start(async (job, ctx) => {
      for (const accountId of String(job.target).split(",")) {
        await ctx.ingest({
          source: "adjust",
          accountId,
          kind: "cohort",
          reportingDate: job.date,
          hours: [],
          hourlyUnavailable: false,
          fxProvisional: false,
          payload: `{"rows":["${accountId}"]}`,
        });
      }
    });
    const queue = registry.queue(QUEUE);
    const jobData = (target: string) => ({
      ...data(group, { platform: "adjust", kind: "cohort", target }),
      accountIds: members,
    });
    const allowed = await queue.add("pull", jobData(members.join(",")));
    const asGroup = await queue.add("pull", jobData(group));
    const outsider = await queue.add("pull", jobData(uniqueName("tok")));
    await settle(3);

    expect((await queue.getJob(allowed.id ?? ""))?.finishedOn).toBeDefined();
    expect((await queue.getJob(allowed.id ?? ""))?.failedReason).toBeUndefined();
    expect((await queue.getJob(asGroup.id ?? ""))?.failedReason).toMatch(/cannot ingest adjust\//);
    expect((await queue.getJob(outsider.id ?? ""))?.failedReason).toMatch(/cannot ingest adjust\//);
    expect(await redis.xlen(stream)).toBe(2);
  });

  it("does not write or publish once the pull lock was lost to another owner", async () => {
    const account = uniqueName("act");
    const key = pullLockKey({ platform: "meta", accountId: account, date: "2026-12-12", kind: "delivery" });
    let attempts = 0;
    start(
      async (job, ctx) => {
        attempts += 1;
        await redis.set(key, "another-owner", "PX", 5_000);
        await sleep(250);
        return ctx.ingest({
          source: "meta",
          accountId: job.accountId,
          kind: "delivery",
          reportingDate: job.date,
          hours: [1],
          hourlyUnavailable: false,
          fxProvisional: false,
          payload: '{"rows":[1]}',
        });
      },
      { lockTtlMs: 300 },
    );
    const queue = registry.queue(QUEUE);
    const job = await queue.add("pull", data(account), { attempts: 1 });
    await settle(1);
    expect(attempts).toBe(1);
    expect((await queue.getJob(job.id ?? ""))?.failedReason).toMatch(/lock/);
    expect(objects.puts).toBe(0);
    expect(await redis.xlen(stream)).toBe(0);
  });

  it("rejects a job that is not a pull job", async () => {
    let calls = 0;
    start(() => {
      calls += 1;
      return Promise.resolve();
    });
    const queue = registry.queue(QUEUE);
    await queue.add("tick", { queue: QUEUE });
    await settle(1);
    expect(calls).toBe(0);
    expect((await queue.getJobs(["failed"]))[0]?.failedReason).toMatch(/cannot run job tick/);
  });
  it("holds an old day back while data-core is behind, without calling the platform or failing the job", async () => {
    const depth = { value: 5_000 };
    const reader = { backlog: () => Promise.resolve(depth.value) };
    const gate = new BacklogGate(reader, stream, "data-core", undefined, Date.now, 0);
    let calls = 0;
    start(
      () => {
        calls += 1;
        return Promise.resolve("pulled");
      },
      { backlog: gate },
    );
    const queue = registry.queue(QUEUE);
    const old = await queue.add("pull", data(uniqueName("act"), { date: "2026-12-05" }));
    await waitFor(async () => ((await old.getState()) === "delayed" ? true : undefined));
    expect(calls).toBe(0);
    expect((await queue.getJob(old.id ?? ""))?.data).not.toHaveProperty("rateLimitDelays");
  });

  it("still pulls today while an older day waits behind the same backlog", async () => {
    const reader = { backlog: () => Promise.resolve(1_000) };
    const gate = new BacklogGate(reader, stream, "data-core", undefined, Date.now, 0);
    let calls = 0;
    start(
      () => {
        calls += 1;
        return Promise.resolve("pulled");
      },
      { backlog: gate },
    );
    const queue = registry.queue(QUEUE);
    await queue.add("pull", data(uniqueName("act"), { date: "2026-12-12" }));
    await settle(1);
    expect(calls).toBe(1);
  });
});
