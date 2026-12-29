import {
  APP_BUNDLE_IDS_EVERY_MS,
  CREATIVE_IDENTITY_EVERY_MS,
  ingestionEnabled,
  PULL_QUEUES,
  scheduleAppBundleIds,
  scheduleCreativeIdentity,
  startAiAttributes,
  startAiInsights,
  startVideoFacts,
  startCredentialCheck,
  startEnrichment,
  startPullQueues,
  syncServedSchedulers,
} from "./ingestion-host";
import { createSchedulerHost, type SchedulerRuntime } from "./scheduler/host";
import { MemorySchedulerStore } from "./scheduler/testing/memory-store";

import type { PullHandler } from "./runtime/pull-processor";
import type { QueueWorkerHandlers } from "./runtime/worker-runtime";

function fakeRuntime(): { runtime: SchedulerRuntime; started: Map<string, QueueWorkerHandlers> } {
  const started = new Map<string, QueueWorkerHandlers>();
  const runtime = {
    registry: { syncSchedulers: () => Promise.resolve() },
    queue: () => ({ addBulk: () => Promise.resolve([]) }),
    startQueueWorker: (name: string, handlers: QueueWorkerHandlers) => {
      if (started.has(name)) throw new Error(`queue ${name} already has a worker`);
      started.set(name, handlers);
      return {};
    },
  } as unknown as SchedulerRuntime;
  return { runtime, started };
}

const meta: PullHandler<unknown> = () => Promise.resolve({ status: "done" });

describe("startPullQueues", () => {
  it("starts exactly one worker on every queue, scheduler and pull queues alike", async () => {
    const { runtime, started } = fakeRuntime();
    const host = createSchedulerHost(runtime, { source: {}, store: new MemorySchedulerStore() });

    const workers = await startPullQueues(runtime, host, { meta });

    expect([...started.keys()].sort()).toEqual(
      [
        "account-discovery",
        "backfill",
        "delivery-hot",
        "delivery-stabilize",
        "delivery-today",
        "delivery-today-check",
        "gap-recovery",
        "gap-today",
        "reconcile-requests",
        "reconciliation",
        "structure-sync",
      ].sort(),
    );
    expect(workers).toHaveLength(11);
  });

  it("gives every pull queue the meta handler next to the scheduler tick or plan job", async () => {
    const { runtime, started } = fakeRuntime();
    const host = createSchedulerHost(runtime, { source: {}, store: new MemorySchedulerStore() });

    await startPullQueues(runtime, host, { meta });

    for (const queue of PULL_QUEUES) {
      const handlers = started.get(queue);
      expect(handlers?.pull).toBeDefined();
      expect(handlers?.pull).toHaveProperty("meta");
    }
    expect(started.get("delivery-hot")?.tick).toBeDefined();
    expect(started.get("backfill")?.jobs).toHaveProperty("plan");
    expect(started.get("gap-recovery")?.pull).toBeUndefined();
  });
});

describe("startPullQueues extra jobs", () => {
  it("adds the extra jobs of a queue next to its scheduler tick and pull handlers", async () => {
    const { runtime, started } = fakeRuntime();
    const host = createSchedulerHost(runtime, { source: {}, store: new MemorySchedulerStore() });
    const identity = (): Promise<string> => Promise.resolve("ran");

    await startPullQueues(runtime, host, { meta }, { "structure-sync": { "creative-identity": identity } });

    const handlers = started.get("structure-sync");
    expect(handlers?.jobs).toEqual({ "creative-identity": identity });
    expect(handlers?.tick).toBeDefined();
    expect(handlers?.pull).toHaveProperty("meta");
    expect(started.get("backfill")?.jobs).not.toHaveProperty("creative-identity");
  });
});

describe("scheduleCreativeIdentity", () => {
  it("repeats the creative-identity job on the structure-sync queue", async () => {
    const upsertJobScheduler = jest.fn(() => Promise.resolve());
    const queue = jest.fn(() => ({ upsertJobScheduler }));

    await scheduleCreativeIdentity({ queue } as never);

    expect(queue).toHaveBeenCalledWith("structure-sync");
    expect(upsertJobScheduler).toHaveBeenCalledWith(
      "creative-identity-schedule",
      { every: CREATIVE_IDENTITY_EVERY_MS },
      { name: "creative-identity", data: {} },
    );
  });
});

describe("scheduleAppBundleIds", () => {
  it("repeats the app-bundle-ids job on the structure-sync queue", async () => {
    const upsertJobScheduler = jest.fn(() => Promise.resolve());
    const queue = jest.fn(() => ({ upsertJobScheduler }));

    await scheduleAppBundleIds({ queue } as never);

    expect(queue).toHaveBeenCalledWith("structure-sync");
    expect(upsertJobScheduler).toHaveBeenCalledWith(
      "app-bundle-ids-schedule",
      { every: APP_BUNDLE_IDS_EVERY_MS },
      { name: "app-bundle-ids", data: {} },
    );
  });
});

describe("ingestionEnabled", () => {
  it("is on only when both Redis and Postgres are configured", () => {
    expect(ingestionEnabled({ REDIS_URL: "redis://r:6379", DATABASE_URL: "postgres://p/db" })).toBe(true);
    expect(ingestionEnabled({ REDIS_URL: "redis://r:6379" })).toBe(false);
    expect(ingestionEnabled({ DATABASE_URL: "postgres://p/db", REDIS_URL: "" })).toBe(false);
    expect(ingestionEnabled({})).toBe(false);
  });
});

describe("startAiAttributes", () => {
  it("runs the ai-attributes tick on its own queue", () => {
    const { runtime, started } = fakeRuntime();
    const tick = (): Promise<string> => Promise.resolve("ran");

    startAiAttributes(runtime, tick);

    expect([...started.keys()]).toEqual(["ai-attributes"]);
    expect(started.get("ai-attributes")?.tick).toBe(tick);
  });
});

describe("startAiInsights", () => {
  it("runs the jobs the daily Evaluation adds on the ai-insights queue", () => {
    const { runtime, started } = fakeRuntime();
    const handler = (): Promise<string> => Promise.resolve("ran");

    startAiInsights(runtime, handler);

    expect([...started.keys()]).toEqual(["ai-insights"]);
    expect(started.get("ai-insights")?.jobs).toEqual({ "ai-insights": handler });
  });
});

describe("startVideoFacts", () => {
  it("runs the video-facts tick on its own queue", () => {
    const { runtime, started } = fakeRuntime();
    const tick = (): Promise<string> => Promise.resolve("ran");

    startVideoFacts(runtime, tick);

    expect([...started.keys()]).toEqual(["video-facts"]);
    expect(started.get("video-facts")?.tick).toBe(tick);
  });
});

describe("startCredentialCheck", () => {
  it("runs the credential-check tick on its own queue", () => {
    const { runtime, started } = fakeRuntime();
    const tick = (): Promise<string> => Promise.resolve("ran");

    startCredentialCheck(runtime, tick);

    expect([...started.keys()]).toEqual(["credential-check"]);
    expect(started.get("credential-check")?.tick).toBe(tick);
  });
});

describe("startEnrichment", () => {
  function enrichmentRuntime() {
    const started = new Map<string, QueueWorkerHandlers>();
    const add = jest.fn(() => Promise.resolve({}));
    const upsertJobScheduler = jest.fn(() => Promise.resolve({}));
    const runtime = {
      redis: {},
      queue: jest.fn(() => ({ add, upsertJobScheduler })),
      startQueueWorker: (name: string, handlers: QueueWorkerHandlers) => {
        started.set(name, handlers);
        return { name };
      },
    };
    return { runtime, started, add, upsertJobScheduler };
  }

  it("runs the sync tick and the apply job on enrichment-sync and schedules nothing else", () => {
    const { runtime, started, upsertJobScheduler } = enrichmentRuntime();
    const apply = (): Promise<string> => Promise.resolve("applied");
    const settings = { current: () => Promise.resolve(null), rejected: jest.fn(), accepted: jest.fn() };

    startEnrichment(runtime as never, { settings, sql: { query: () => Promise.resolve({ rows: [] }) } }, { apply });

    const handlers = started.get("enrichment-sync");
    expect(handlers?.tick).toBeDefined();
    expect(handlers?.jobs).toEqual({ "enrichment-apply": apply });
    expect(upsertJobScheduler).not.toHaveBeenCalled();
  });

  it("enqueues one deduplicated apply job after every tick, even while the connection is off", async () => {
    const { runtime, started, add } = enrichmentRuntime();
    const settings = { current: () => Promise.resolve(null), rejected: jest.fn(), accepted: jest.fn() };
    startEnrichment(
      runtime as never,
      { settings, sql: { query: () => Promise.resolve({ rows: [] }) } },
      { apply: () => Promise.resolve() },
    );

    const outcome: unknown = await started.get("enrichment-sync")?.tick?.({} as never);

    expect(outcome).toEqual({ status: "disabled" });
    expect(add).toHaveBeenCalledWith("enrichment-apply", {}, { deduplication: { id: "enrichment-apply" } });
  });
});

describe("syncServedSchedulers", () => {
  it("passes only the queues that have a worker, so a queue without one gets no repeat tick", async () => {
    const syncSchedulers = jest.fn(() => Promise.resolve());

    await syncServedSchedulers({ registry: { syncSchedulers } } as never, [
      { name: "delivery-hot" },
      { name: "enrichment-sync" },
      { name: "fx-daily" },
    ]);

    expect(syncSchedulers).toHaveBeenCalledWith(["fx-daily", "delivery-hot", "enrichment-sync"]);
  });
});
