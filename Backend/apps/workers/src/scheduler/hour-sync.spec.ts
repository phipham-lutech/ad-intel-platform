import { runHourSyncs } from "./hour-sync";
import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";

const NOW = Date.parse("2026-12-13T10:20:00+07:00");
const GOOGLE = "5b2f8f4e-0f3c-4c1e-9d3f-111111111111";
const META = "5b2f8f4e-0f3c-4c1e-9d3f-222222222222";

function setup() {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-g", "google");
  store.addCredential("cred-m", "meta");
  store.addAccount({ id: GOOGLE, platform: "google", externalId: "101", isTracked: true, credentialId: "cred-g" });
  store.addAccount({ id: META, platform: "meta", externalId: "act_1", isTracked: true, credentialId: "cred-m" });
  const sink = new MemoryJobSink();
  const pick = (id: string, adAccountId: string, reportingDate: string, hours: number[]): void => {
    store.hourSyncs.push({ id, adAccountId, reportingDate, hours });
  };
  return { store, sink, pick, run: () => runHourSyncs({ store, sink, now: () => NOW }) };
}

describe("runHourSyncs", () => {
  it("pulls exactly the picked hours at once, on the queue of each day", async () => {
    const { sink, pick, run } = setup();
    pick("r1", GOOGLE, "2026-12-13", [8, 7]);
    pick("r2", META, "2026-12-12", [22]);

    expect(await run()).toEqual({ jobs: 2 });
    expect(sink.jobs).toEqual([
      {
        queue: "delivery-today",
        dedupeId: "picked-7.8|google|101|delivery|2026-12-13",
        data: {
          platform: "google",
          accountId: "101",
          date: "2026-12-13",
          kind: "delivery",
          tier: "hot",
          granularity: "hourly",
          hours: [7, 8],
          force: true,
        },
      },
      expect.objectContaining({ queue: "delivery-hot", dedupeId: "picked-22|meta|act_1|delivery|2026-12-12" }),
    ]);
    // A priority would put the job behind every pull that has none.
    for (const job of sink.jobs) expect(job.priority).toBeUndefined();
  });

  it("merges the open requests of one Ad Account and day into one pull, and queues them once", async () => {
    const { sink, pick, run } = setup();
    pick("r1", GOOGLE, "2026-12-13", [7]);
    pick("r2", GOOGLE, "2026-12-13", [7, 3]);

    await run();
    expect(sink.jobs.map((job) => job.data.hours)).toEqual([[3, 7]]);
    expect(await run()).toEqual({ jobs: 0 });
    expect(sink.jobs).toHaveLength(1);
  });

  it("keeps a day past the hot window on its own queue", async () => {
    const { sink, pick, run } = setup();
    pick("r1", META, "2026-12-05", [1]);
    await run();
    expect([sink.jobs[0]?.queue, sink.jobs[0]?.data.tier]).toEqual(["delivery-stabilize", "stabilization"]);
  });

  it("closes the request of an Ad Account that is not pulled, without a pull", async () => {
    const { store, sink, pick, run } = setup();
    store.setCredentialStatus("cred-m", "error");
    pick("r1", META, "2026-12-13", [1]);

    expect(await run()).toEqual({ jobs: 0 });
    expect(sink.jobs).toEqual([]);
    expect(await store.openHourSyncs()).toEqual([]);
  });

  it("leaves the request open when the pulls cannot be queued", async () => {
    const { store, pick } = setup();
    pick("r1", META, "2026-12-13", [1]);
    const sink = { enqueue: () => Promise.reject(new Error("redis down")) };

    await expect(runHourSyncs({ store, sink, now: () => NOW })).rejects.toThrow("redis down");
    expect(await store.openHourSyncs()).toHaveLength(1);
  });
});
