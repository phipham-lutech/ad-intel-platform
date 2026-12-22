import { BullJobSink } from "./bull-job-sink";
import { deliveryJob } from "./pull-jobs";
import { QueueRegistry } from "../runtime/queue-registry";
import { account } from "./testing/fixtures";
import { connectTestRedis, describeRedis, uniqueName, waitFor } from "../runtime/testing/redis-test-kit";

import type { Redis } from "ioredis";

describeRedis("BullJobSink", () => {
  jest.setTimeout(30_000);

  let redis: Redis;
  let registry: QueueRegistry;
  let sink: BullJobSink;
  const meta = account("meta", uniqueName("act"));

  beforeAll(() => {
    redis = connectTestRedis();
    registry = new QueueRegistry(redis, { prefix: uniqueName("bull-sink") });
    sink = new BullJobSink((name) => registry.queue(name));
  });

  afterAll(async () => {
    await registry.close();
    redis.disconnect();
  });

  async function waiting(): Promise<string[]> {
    const jobs = await registry.queue("delivery-hot").getJobs(["waiting", "prioritized", "delayed"]);
    return jobs.map((job) => `${job.name}:${(job.data as { date: string }).date}`);
  }

  it("adds each pull job to its queue under the job name the pull processor runs", async () => {
    await sink.enqueue([
      deliveryJob("delivery-hot", "hot", meta, "2026-12-13"),
      deliveryJob("delivery-hot", "hot", meta, "2026-12-12"),
    ]);

    expect((await waiting()).sort()).toEqual(["pull:2026-12-12", "pull:2026-12-13"]);
    const [job] = await registry.queue("delivery-hot").getJobs(["waiting", "prioritized"]);
    expect(job?.data).toMatchObject({ platform: "meta", accountId: meta.externalId, kind: "delivery", tier: "hot" });
  });

  it("hands a job its priority so today is taken before an older day already in the queue", async () => {
    const other = account("meta", uniqueName("act"));
    await sink.enqueue([
      { ...deliveryJob("delivery-hot", "hot", other, "2026-11-06"), priority: 8 },
      { ...deliveryJob("delivery-hot", "hot", other, "2026-11-13"), priority: 1 },
    ]);

    const jobs = await registry.queue("delivery-hot").getJobs(["prioritized"]);
    const byDate = new Map(jobs.map((job) => [(job.data as { date: string }).date, job.priority]));
    expect(byDate.get("2026-11-13")).toBe(1);
    expect(byDate.get("2026-11-06")).toBe(8);
  });

  it("keeps one job per pull while an earlier one is still waiting", async () => {
    await sink.enqueue([deliveryJob("delivery-hot", "hot", meta, "2026-12-13")]);
    await sink.enqueue([deliveryJob("delivery-hot", "hot", meta, "2026-12-13")]);

    expect((await waiting()).filter((name) => name === "pull:2026-12-13")).toHaveLength(1);
  });

  it("accepts the same pull again once the earlier job has finished", async () => {
    const queue = registry.queue("delivery-hot");
    const worker = registry.worker("delivery-hot", () => Promise.resolve("done"));
    await waitFor(async () => ((await waiting()).length === 0 ? true : undefined));
    expect((await queue.getJobCounts("completed")).completed).toBeGreaterThanOrEqual(2);

    await sink.enqueue([deliveryJob("delivery-hot", "hot", meta, "2026-12-13")]);
    await waitFor(async () => (((await queue.getJobCounts("completed")).completed ?? 0) >= 3 ? true : undefined));
    await worker.close();
  });

  it("separates a gap job from a hot job of the same date", async () => {
    await sink.enqueue([
      deliveryJob("delivery-stabilize", "stabilization", meta, "2026-12-08"),
      deliveryJob("delivery-stabilize", "stabilization", meta, "2026-12-08", { hours: [3], scope: "gap" }),
    ]);
    const jobs = await registry.queue("delivery-stabilize").getJobs(["waiting", "prioritized", "delayed"]);
    expect(jobs).toHaveLength(2);
  });
});
