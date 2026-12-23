import { loadSchedulerConfig } from "./config";
import { failedRunError, runReconciliation } from "./reconcile";
import { MemoryJobSink } from "./testing/memory-sink";
import { MemorySchedulerStore } from "./testing/memory-store";

import type { TrackedAccount } from "./types";

const NOW = Date.parse("2026-12-13T03:00:00+07:00");
const FIRST = "5b2f8f4e-0f3c-4c1e-9d3f-111111111111";
const SECOND = "5b2f8f4e-0f3c-4c1e-9d3f-222222222222";

function setup(): { store: MemorySchedulerStore; sink: MemoryJobSink; first: TrackedAccount; second: TrackedAccount } {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-1", "meta");
  const first = store.addAccount({
    id: FIRST,
    platform: "meta",
    externalId: "act_101",
    isTracked: true,
    credentialId: "cred-1",
  });
  const second = store.addAccount({
    id: SECOND,
    platform: "meta",
    externalId: "act_202",
    isTracked: true,
    credentialId: "cred-1",
  });
  store.suspects.push(
    { account: first, reportingDate: "2026-12-10", reportingHour: 4 },
    { account: second, reportingDate: "2026-12-11", reportingHour: 9 },
  );
  return { store, sink: new MemoryJobSink(), first, second };
}

const run = (store: MemorySchedulerStore, sink: MemoryJobSink, adAccountId?: string) =>
  runReconciliation({ store, sink, config: loadSchedulerConfig({}), now: () => NOW }, { adAccountId });

const accountsOf = (sink: MemoryJobSink) => [...new Set(sink.jobs.map((job) => job.data.accountId))].sort();

describe("runReconciliation", () => {
  it("re-pulls the suspect hours and the window of every tracked Ad Account", async () => {
    const { store, sink } = setup();
    const report = await run(store, sink);
    expect(accountsOf(sink)).toEqual(["act_101", "act_202"]);
    expect(report).toEqual({ reenqueued: 2, windowFrom: "2026-12-06", windowTo: "2026-12-12", jobs: 16 });
  });

  it("re-pulls only the Ad Account a request names", async () => {
    const { store, sink } = setup();
    const report = await run(store, sink, FIRST);
    expect(accountsOf(sink)).toEqual(["act_101"]);
    expect(report).toEqual({ reenqueued: 1, windowFrom: "2026-12-06", windowTo: "2026-12-12", jobs: 8 });
  });

  it("re-pulls nothing for a named Ad Account that is no longer pulled", async () => {
    const { store, sink } = setup();
    store.setCredentialStatus("cred-1", "error");
    const report = await run(store, sink, FIRST);
    expect(sink.jobs).toEqual([]);
    expect(report.jobs).toBe(0);
  });
});

describe("failedRunError", () => {
  it("keeps the message of an Error", () => {
    expect(failedRunError(new Error("db down"))).toBe("db down");
  });

  it("names an unknown failure when the thrown value is not an Error", () => {
    expect(failedRunError("boom")).toBe("unknown error");
  });

  it("cuts a long message to 500 characters", () => {
    expect(failedRunError(new Error("x".repeat(900)))).toHaveLength(500);
  });

  it("never keeps a token or a secret", () => {
    const message = failedRunError(
      new Error("GET /insights?access_token=EAAB1234567890abcdefXYZ failed: Authorization: Bearer abcdefghijklmnop"),
    );
    expect(message).not.toContain("EAAB1234567890abcdefXYZ");
    expect(message).not.toContain("abcdefghijklmnop");
    expect(message).toContain("[redacted]");
  });
});
