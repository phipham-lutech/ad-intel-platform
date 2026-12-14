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

  it("registers the repeat ticks of every queue, then starts the workers of the queues only it serves", async () => {
    const { runtime, started, synced } = fakeRuntime();
    const host = createSchedulerHost(runtime, { source: {}, store: new MemorySchedulerStore() });

    const workers = await host.start();

    expect(synced).toEqual([0]);
    expect(started.sort()).toEqual(["account-discovery", "gap-recovery"]);
    expect(workers).toHaveLength(2);
    await host.close();
  });

  it("exposes the queue handlers for the queues whose pull handlers belong to the pullers", () => {
    const host = createSchedulerHost(fakeRuntime().runtime, { source: {}, store: new MemorySchedulerStore() });
    expect(host.scheduler.queueHandlers("delivery-hot").tick).toBeDefined();
    expect(host.scheduler.queueHandlers("backfill").jobs).toBeDefined();
  });
});
