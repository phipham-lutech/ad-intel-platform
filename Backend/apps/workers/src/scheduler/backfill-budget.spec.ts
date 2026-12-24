import { RateLimitedError, type PullHandler } from "../runtime/pull-processor";
import { MemoryObjectStore } from "../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../runtime/testing/redis-test-kit";
import { createWorkerRuntime, type WorkerRuntime } from "../runtime/worker-runtime";

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

// A bucket of 10 tokens that practically never refills, so a pull can only spend what is in it.
const rateLimits = { default: { capacity: 10, refillPerSecond: 0.000001 } };

async function spendUntilRefused(takeToken: () => Promise<void>): Promise<number> {
  let taken = 0;
  try {
    for (;;) {
      await takeToken();
      taken += 1;
    }
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return taken;
    }
    throw error;
  }
}

describeRedis("token bucket shares of one Ad Account", () => {
  jest.setTimeout(30_000);

  let runtime: WorkerRuntime;

  function boot(share?: string): void {
    runtime = createWorkerRuntime({
      source: {
        ...baseEnv,
        REDIS_URL: redisUrl ?? "",
        ...(share === undefined ? {} : { BACKFILL_BUCKET_SHARE: share }),
      },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-share"),
      streamName: uniqueName("ingest.raw.test"),
      rateLimits,
    });
    const spend: PullHandler<number> = (_data, context) => spendUntilRefused(() => context.takeToken());
    runtime.startPullWorker("backfill", spend);
    runtime.startPullWorker("delivery-hot", spend);
    runtime.startPullWorker("delivery-today", spend);
  }

  afterEach(async () => {
    await runtime.close();
  });

  async function pull(
    queue: "backfill" | "delivery-hot" | "delivery-today",
    accountId: string,
    date: string,
  ): Promise<number> {
    const job = await runtime.queue(queue).add("pull", { platform: "meta", accountId, date, kind: "delivery" });
    return waitFor(async () => {
      const state = await job.getState();
      if (state === "failed") {
        throw new Error(job.failedReason);
      }
      if (state !== "completed") {
        return undefined;
      }
      const done = await runtime.queue(queue).getJob(job.id ?? "");
      return (done?.returnvalue as { value: number }).value;
    });
  }

  it("lets backfill spend at most 20% of the bucket of an Ad Account by default", async () => {
    boot();
    const account = uniqueName("act");

    expect(await pull("backfill", account, "2026-12-01")).toBe(2);
  });

  it("leaves the other 80% to today's pull of the same Ad Account", async () => {
    boot();
    const account = uniqueName("act");
    await pull("backfill", account, "2026-12-01");

    expect(await pull("delivery-today", account, "2026-12-13")).toBe(8);
  });

  it("keeps 40% of the bucket for delivery-today when delivery-hot has spent all it may", async () => {
    boot();
    const account = uniqueName("act");

    expect(await pull("delivery-hot", account, "2026-12-12")).toBe(6);
    expect(await pull("delivery-today", account, "2026-12-13")).toBe(4);
  });

  it("takes the share from BACKFILL_BUCKET_SHARE", async () => {
    boot("0.35");

    expect(await pull("backfill", uniqueName("act"), "2026-12-01")).toBe(3);
  });

  it("does not count the share of one Ad Account against another", async () => {
    boot();
    await pull("backfill", uniqueName("act"), "2026-12-01");

    expect(await pull("backfill", uniqueName("act"), "2026-12-01")).toBe(2);
  });
});
