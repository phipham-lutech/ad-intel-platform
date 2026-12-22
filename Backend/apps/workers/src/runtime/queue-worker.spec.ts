import { MemoryObjectStore } from "./testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "./testing/redis-test-kit";
import { createWorkerRuntime, type WorkerRuntime } from "./worker-runtime";

import type { PullOutcome } from "./pull-processor";

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

function pullData(platform: string): Record<string, string> {
  return { platform, accountId: uniqueName("act"), date: "2026-12-12", kind: "delivery" };
}

describeRedis("queue worker routing", () => {
  let runtime: WorkerRuntime;

  beforeEach(() => {
    runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-route"),
      streamName: uniqueName("ingest.raw.test"),
      backoffBaseMs: 5,
    });
  });

  afterEach(async () => {
    await runtime.close();
  });

  async function finalState(queueName: "delivery-hot", jobId: string | undefined): Promise<string> {
    return waitFor(async () => {
      const state = await runtime.queue(queueName).getJobState(jobId ?? "");
      return state === "completed" || state === "failed" ? state : undefined;
    });
  }

  it("sends each pull job only to the handler of its platform on a shared queue", async () => {
    const seen: string[] = [];
    runtime.startPullWorker("delivery-hot", {
      meta: (data) => Promise.resolve(seen.push(`meta:${data.platform}`)),
      google: (data) => Promise.resolve(seen.push(`google:${data.platform}`)),
    });
    const queue = runtime.queue("delivery-hot");
    const jobs = await Promise.all([
      queue.add("pull", pullData("meta")),
      queue.add("pull", pullData("google")),
      queue.add("pull", pullData("meta")),
    ]);
    for (const job of jobs) {
      expect(await finalState("delivery-hot", job.id)).toBe("completed");
    }
    expect(seen.sort()).toEqual(["google:google", "meta:meta", "meta:meta"]);
  });

  it("dead-letters a pull job for a platform with no handler without retrying it", async () => {
    runtime.startPullWorker("delivery-hot", { meta: () => Promise.resolve(1) });
    const job = await runtime.queue("delivery-hot").add("pull", pullData("tiktok"));
    expect(await finalState("delivery-hot", job.id)).toBe("failed");
    const failed = await runtime.queue("delivery-hot").getJob(job.id ?? "");
    expect(failed?.attemptsMade).toBe(1);
    expect(failed?.failedReason).toMatch(/no pull handler for platform tiktok/);
    await waitFor(async () =>
      (await runtime.deadLetters.queue.getJobCounts("waiting")).waiting === 1 ? true : undefined,
    );
  });

  it("completes scheduler ticks on a pull queue without a tick handler instead of dead-lettering them", async () => {
    runtime.startPullWorker("delivery-hot", { meta: () => Promise.resolve(1) });
    const tick = await runtime.queue("delivery-hot").add("tick", { queue: "delivery-hot" });
    expect(await finalState("delivery-hot", tick.id)).toBe("completed");
    const done = await runtime.queue("delivery-hot").getJob(tick.id ?? "");
    expect(done?.returnvalue).toEqual({ status: "skipped", reason: "no-tick-handler" });
    expect(await runtime.deadLetters.queue.getJobCounts("waiting")).toEqual({ waiting: 0 });
  });

  it("runs the tick handler and the pull handlers of a queue in one worker", async () => {
    const ticks: unknown[] = [];
    runtime.startQueueWorker("delivery-hot", {
      tick: (job) => Promise.resolve(ticks.push(job.data)),
      pull: { meta: () => Promise.resolve("pulled") },
    });
    const queue = runtime.queue("delivery-hot");
    const tick = await queue.add("tick", { queue: "delivery-hot" });
    const pull = await queue.add("pull", pullData("meta"));
    expect(await finalState("delivery-hot", tick.id)).toBe("completed");
    expect(await finalState("delivery-hot", pull.id)).toBe("completed");
    expect(ticks).toEqual([{ queue: "delivery-hot" }]);
    const done = await queue.getJob(pull.id ?? "");
    expect((done?.returnvalue as PullOutcome<string>).status).toBe("done");
  });

  it("dead-letters a job whose name has no route", async () => {
    runtime.startQueueWorker("delivery-hot", { pull: { meta: () => Promise.resolve(1) } });
    const job = await runtime.queue("delivery-hot").add("mystery", {});
    expect(await finalState("delivery-hot", job.id)).toBe("failed");
    expect((await runtime.queue("delivery-hot").getJob(job.id ?? ""))?.attemptsMade).toBe(1);
  });

  it("refuses a second worker on the same queue so platform handlers never compete for jobs", () => {
    runtime.startPullWorker("delivery-hot", { meta: () => Promise.resolve(1) });
    expect(() => runtime.startPullWorker("delivery-hot", { google: () => Promise.resolve(1) })).toThrow(
      /already has a worker/,
    );
  });
});
