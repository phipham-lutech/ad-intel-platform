import { MemoryEnrichmentAlerts } from "./alerts";
import { AdsManagementError } from "./client";
import { MemoryEnrichmentCursorStore, RedisEnrichmentCursorStore } from "./cursor-store";
import { createEnrichmentSyncTick } from "./handler";
import { silentLogger } from "./ports";
import { MemoryEnrichmentStagingStore } from "./staging-store";
import { creative, page } from "./testing/fixture";
import { MemoryObjectStore } from "../../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../../runtime/testing/redis-test-kit";
import { createWorkerRuntime } from "../../runtime/worker-runtime";

import type { EnrichmentSyncDeps } from "./sync";
import type { PullHandler } from "../../runtime/pull-processor";

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

describeRedis("enrichment-sync when Ads Management is down", () => {
  it("completes its tick with an alert and leaves delivery-hot untouched", async () => {
    const runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-enrich"),
      streamName: uniqueName("ingest.raw.enrich"),
      backoffBaseMs: 5,
    });
    const alerts = new MemoryEnrichmentAlerts();
    let fetches = 0;
    const sync: EnrichmentSyncDeps = {
      source: {
        fetchPage: () => {
          fetches += 1;
          return Promise.reject(new AdsManagementError("UNAVAILABLE", "HTTP 503"));
        },
      },
      staging: new MemoryEnrichmentStagingStore(),
      cursors: new MemoryEnrichmentCursorStore(),
      alerts,
      logger: silentLogger,
      pageSize: 10,
      maxPagesPerRun: 5,
    };
    runtime.startQueueWorker("enrichment-sync", { tick: createEnrichmentSyncTick({ sync }) });
    const deliver: PullHandler<string> = (data) => Promise.resolve(`delivered ${data.accountId}`);
    runtime.startPullWorker("delivery-hot", deliver);

    const tickJob = await runtime.queue("enrichment-sync").add("tick", { queue: "enrichment-sync" });
    const pullJob = await runtime.queue("delivery-hot").add("pull", {
      platform: "meta",
      accountId: uniqueName("act_iso"),
      date: "2026-12-12",
      kind: "delivery",
    });

    await waitFor(async () => ((await pullJob.getState()) === "completed" ? true : undefined));
    await waitFor(async () => ((await tickJob.getState()) === "completed" ? true : undefined));
    expect(alerts.open).toBe(true);
    expect(fetches).toBe(1);
    expect((await runtime.queue("enrichment-sync").getJob(tickJob.id ?? ""))?.attemptsMade).toBe(1);
    expect(await runtime.queue("enrichment-sync").getFailedCount()).toBe(0);
    expect(await runtime.queue("delivery-hot").getFailedCount()).toBe(0);
    await runtime.close();
  });
});

describeRedis("RedisEnrichmentCursorStore", () => {
  it("round-trips updated_since and ignores a corrupt value", async () => {
    const runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-cursor"),
    });
    const key = uniqueName("enrichment:test:cursor");
    const store = new RedisEnrichmentCursorStore(runtime.redis, key);
    expect(await store.load()).toEqual({ updatedSince: null });
    await store.save({ updatedSince: "2026-12-13T01:00:00Z" });
    expect(await store.load()).toEqual({ updatedSince: "2026-12-13T01:00:00Z" });
    await runtime.redis.set(key, "garbage");
    expect(await store.load()).toEqual({ updatedSince: null });
    await store.save({ updatedSince: null });
    expect(await runtime.redis.exists(key)).toBe(0);
    await runtime.close();
  });

  it("keeps creative() fixtures contract valid", () => {
    expect(page([creative(1, "2026-12-13T01:00:00Z")]).items).toHaveLength(1);
  });
});
