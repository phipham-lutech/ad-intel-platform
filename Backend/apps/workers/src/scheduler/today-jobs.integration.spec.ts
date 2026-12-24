import { UnrecoverableError } from "bullmq";

import { BullJobSink } from "./bull-job-sink";
import { account } from "./testing/fixtures";
import { MemorySchedulerStore } from "./testing/memory-store";
import { planTierJobs } from "./tiers";
import { todayCheckHandlers } from "./today-check";
import { BullTodayJobs, TODAY_CHECK_QUEUE, TODAY_QUEUE } from "./today-jobs";
import { RateLimitedError, type PullHandler } from "../runtime/pull-processor";
import { MemoryObjectStore } from "../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../runtime/testing/redis-test-kit";
import { createWorkerRuntime, type WorkerRuntime } from "../runtime/worker-runtime";

// In the past, so the jobs these specs run end after any tick of that day.
const DATE = "2026-12-13";

describeRedis("BullTodayJobs on Redis", () => {
  jest.setTimeout(30_000);

  let runtime: WorkerRuntime;
  let jobs: BullTodayJobs;
  let sink: BullJobSink;

  beforeEach(() => {
    runtime = createWorkerRuntime({
      source: {
        R2_ENDPOINT: "https://r2.example.test",
        R2_ACCESS_KEY_ID: "key-id",
        R2_SECRET_ACCESS_KEY: "secret",
        R2_BUCKET_RAW: "raw-bucket",
        REDIS_URL: redisUrl ?? "",
      },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-today"),
      streamName: uniqueName("ingest.raw.test"),
      backoffBaseMs: 600_000,
    });
    jobs = new BullTodayJobs((name) => runtime.queue(name));
    sink = new BullJobSink((name) => runtime.queue(name));
  });

  afterEach(async () => {
    await runtime.close();
  });

  const enqueue = (...ids: string[]): Promise<void> =>
    sink.enqueue(
      planTierJobs(
        TODAY_QUEUE,
        ids.map((id) => account("meta", id)),
        DATE,
        { ages: [0] },
      ),
    );

  const states = async (sinceMs = 0): Promise<Record<string, string>> =>
    Object.fromEntries((await jobs.find(DATE, sinceMs)).map((job) => [job.accountId, job.state]));

  it("tells the state of each pull from what BullMQ keeps of it", async () => {
    const handler: PullHandler<unknown> = ({ accountId }) => {
      if (accountId === "transient") return Promise.reject(new Error("socket hang up"));
      if (accountId === "denied") return Promise.reject(new UnrecoverableError("permission denied"));
      if (accountId === "limited") return Promise.reject(new RateLimitedError(600_000));
      if (accountId === "early") return Promise.resolve({ status: "skipped", reason: "nothing-to-pull" });
      return Promise.resolve({ status: "ingested" });
    };
    await enqueue("transient", "denied", "limited", "early", "fine");
    expect(await states()).toEqual({
      transient: "live",
      denied: "live",
      limited: "live",
      early: "live",
      fine: "live",
    });
    runtime.startPullWorker(TODAY_QUEUE, { meta: handler });

    const expected = {
      transient: "retrying",
      denied: "rejected",
      limited: "rate_limited",
      early: "nothing_due",
      fine: "done",
    };
    await waitFor(async () => {
      const counts = await runtime.queue(TODAY_QUEUE).getJobCounts("completed", "failed", "delayed");
      return counts.completed === 2 && counts.failed === 1 && counts.delayed === 2 ? true : undefined;
    });
    expect(await states()).toEqual(expected);
    // Finished before the asked instant: only the open ones are left.
    expect(await states(Date.now() + 60_000)).toEqual({ transient: "retrying", limited: "rate_limited" });
    expect(await jobs.find("2026-12-12", 0)).toEqual([]);
  });

  it("calls a pull failed once its attempts are used up", async () => {
    runtime.startPullWorker(TODAY_QUEUE, { meta: () => Promise.reject(new Error("socket hang up")) });
    const [spec] = planTierJobs(TODAY_QUEUE, [account("meta", "last")], DATE, { ages: [0] });
    await runtime.queue(TODAY_QUEUE).add("pull", spec?.data, { attempts: 1 });
    await waitFor(async () => ((await states()).last === "failed" ? true : undefined));
  });

  it("calls a pull that succeeded on a retry done, though BullMQ keeps the reason it failed before", async () => {
    let calls = 0;
    runtime.startPullWorker(TODAY_QUEUE, {
      meta: () => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error("socket hang up")) : Promise.resolve({ status: "ingested" });
      },
    });
    await enqueue("again");
    const retrying = await waitFor(async () => (await jobs.find(DATE, 0)).find((job) => job.state === "retrying"));
    expect(await jobs.runNow(retrying.id)).toBe(true);
    await waitFor(async () => ((await runtime.queue(TODAY_QUEUE).getCompletedCount()) === 1 ? true : undefined));

    const stored = await runtime.queue(TODAY_QUEUE).getJob(retrying.id);
    expect(stored?.failedReason).toBe("socket hang up");
    expect(await jobs.find(DATE, 0)).toEqual([
      { id: retrying.id, platform: "meta", accountId: "again", state: "done" },
    ]);
  });

  it("ignores a pull of a few missing hours", async () => {
    const [spec] = planTierJobs(TODAY_QUEUE, [account("meta", "gap")], DATE, { ages: [0] });
    await runtime.queue(TODAY_QUEUE).add("pull", { ...spec?.data, hours: [3] });
    expect(await jobs.find(DATE, 0)).toEqual([]);
  });

  it("mends a failed tick end to end: retries the one in backoff, leaves the others, and verifies later", async () => {
    const calls: string[] = [];
    let down = true;
    runtime.startPullWorker(TODAY_QUEUE, {
      meta: ({ accountId }) => {
        calls.push(accountId);
        return down && accountId === "1" ? Promise.reject(new Error("socket hang up")) : Promise.resolve({});
      },
    });
    await enqueue("1", "2");
    await waitFor(async () => {
      const counts = await runtime.queue(TODAY_QUEUE).getJobCounts("completed", "delayed");
      return counts.completed === 1 && counts.delayed === 1 ? true : undefined;
    });
    down = false;

    const store = new MemorySchedulerStore();
    store.addCredential("cred", "meta");
    for (const id of ["1", "2", "3"]) {
      store.addAccount({ id, platform: "meta", externalId: id, isTracked: true, credentialId: "cred" });
    }
    const slot = Date.parse(`${DATE}T10:01:00+07:00`);
    const worker = runtime.startQueueWorker(
      TODAY_CHECK_QUEUE,
      todayCheckHandlers({ store, sink, jobs, everyMs: 900_000, now: () => slot + 120_000, warn: () => undefined }),
    );
    const failures: Error[] = [];
    worker.on("failed", (_job, error) => failures.push(error));
    await runtime.queue(TODAY_CHECK_QUEUE).add("tick", {});

    await waitFor(() => (calls.length === 4 ? true : undefined));
    expect(calls.slice(0, 2).sort()).toEqual(["1", "2"]);
    expect(calls.slice(2).sort()).toEqual(["1", "3"]);
    expect(failures).toEqual([]);
    const later = await runtime.queue(TODAY_CHECK_QUEUE).getJobs(["delayed"]);
    expect(later.map((job) => ({ name: job.name, data: job.data as unknown }))).toEqual([
      { name: "verify", data: { slotMs: slot } },
    ]);
  });

  it("reports that a job no longer waiting cannot be run now", async () => {
    await enqueue("1");
    const [open] = await jobs.find(DATE, 0);
    expect(await jobs.runNow(open?.id ?? "")).toBe(false);
    expect(await jobs.runNow("no-such-job")).toBe(false);
  });
});
