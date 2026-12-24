import { createSchedulerHost, type SchedulerRuntime } from "./host";
import { MemorySchedulerStore } from "./testing/memory-store";

function fakeRuntime(): { runtime: SchedulerRuntime; started: string[]; synced: number[] } {
  const started: string[] = [];
  const synced: number[] = [];
  const runtime = {
    registry: {
      syncSchedulers: () => {
        synced.push(started.length);
        return Promise.resolve();
      },
    },
    queue: () => ({ addBulk: () => Promise.resolve([]) }),
    startQueueWorker: (name: string) => {
      started.push(name);
      return {};
    },
  } as unknown as SchedulerRuntime;
  return { runtime, started, synced };
}

describe("createSchedulerHost", () => {
  it("fails fast without DATABASE_URL when it has to build its own store", () => {
    expect(() => createSchedulerHost(fakeRuntime().runtime, { source: {} })).toThrow(/DATABASE_URL/);
  });

  it("starts the workers of the queues only it serves and leaves the repeat ticks to the host", async () => {
    const { runtime, started, synced } = fakeRuntime();
    const host = createSchedulerHost(runtime, { source: {}, store: new MemorySchedulerStore() });

    const workers = await host.start();

    expect(synced).toEqual([]);
    expect(started.sort()).toEqual([
      "account-discovery",
      "delivery-today-check",
      "gap-recovery",
      "gap-today",
      "reconcile-requests",
      "reconciliation",
    ]);
    expect(workers).toHaveLength(6);
    await host.close();
  });

  it("exposes the queue handlers for the queues whose pull handlers belong to the pullers", () => {
    const host = createSchedulerHost(fakeRuntime().runtime, { source: {}, store: new MemorySchedulerStore() });
    expect(host.scheduler.queueHandlers("delivery-hot").tick).toBeDefined();
    expect(host.scheduler.queueHandlers("backfill").jobs).toBeDefined();
  });
});
