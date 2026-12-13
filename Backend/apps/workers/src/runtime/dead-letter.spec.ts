import { DEAD_LETTER_QUEUE_NAME, DeadLetterQueue } from "./dead-letter";
import { QueueRegistry } from "./queue-registry";
import { connectTestRedis, describeRedis, uniqueName, waitFor } from "./testing/redis-test-kit";

import type { Redis } from "ioredis";

describe("dead letter queue", () => {
  it("has a BullMQ safe name that is not one of the spec 8.2 queues", () => {
    expect(DEAD_LETTER_QUEUE_NAME).toBe("dead-letter");
  });
});

describeRedis("dead letter coverage", () => {
  let redis: Redis;
  let registry: QueueRegistry;
  let deadLetters: DeadLetterQueue;

  beforeEach(() => {
    redis = connectTestRedis();
    const prefix = uniqueName("bull-dlq");
    registry = new QueueRegistry(redis, { prefix, backoffBaseMs: 5 });
    deadLetters = new DeadLetterQueue(redis, { prefix });
  });

  afterEach(async () => {
    await registry.close();
    await deadLetters.close();
    redis.disconnect();
  });

  async function waitForEntries(count: number): Promise<void> {
    await waitFor(async () => ((await deadLetters.queue.getJobCounts("waiting")).waiting === count ? true : undefined));
  }

  it("records a second final failure after the job was retried by hand", async () => {
    const worker = registry.worker("gap-recovery", () => Promise.reject(new Error("still broken")), { concurrency: 1 });
    deadLetters.attach(worker);
    const queue = registry.queue("gap-recovery");
    const job = await queue.add("pull", {}, { attempts: 1 });
    await waitForEntries(1);
    await (await queue.getJob(job.id ?? ""))?.retry("failed");
    await waitForEntries(2);
  });

  it("records a job that the stalled checker failed after it stalled too often", async () => {
    const queue = registry.queue("gap-recovery");
    let unblock = (): void => undefined;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const frozen = registry.worker("gap-recovery", () => blocked, {
      concurrency: 1,
      lockDuration: 200,
      skipLockRenewal: true,
      skipStalledCheck: true,
    });
    const job = await queue.add("pull", { at: Date.now() });
    await waitFor(async () => ((await queue.getJobState(job.id ?? "")) === "active" ? true : undefined));
    await frozen.pause(true);
    const checker = registry.worker("gap-recovery", () => Promise.resolve(), {
      concurrency: 1,
      maxStalledCount: 0,
      stalledInterval: 100,
    });
    deadLetters.attach(checker);
    await waitFor(async () => ((await queue.getJobState(job.id ?? "")) === "failed" ? true : undefined));
    await waitForEntries(1);
    const [entry] = await deadLetters.queue.getJobs(["waiting"]);
    expect(entry?.data).toMatchObject({ queue: "gap-recovery", jobId: job.id });
    unblock();
  });
});
