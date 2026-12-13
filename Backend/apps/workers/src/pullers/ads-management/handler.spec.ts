import { MemoryEnrichmentAlerts } from "./alerts";
import { AdsManagementError } from "./client";
import { MemoryEnrichmentCursorStore } from "./cursor-store";
import { ENRICHMENT_LOCK_KEY, createEnrichmentSyncTick, type EnrichmentLock } from "./handler";
import { silentLogger } from "./ports";
import { MemoryEnrichmentStagingStore } from "./staging-store";
import { creative, page } from "./testing/fixture";

import type { EnrichmentSyncDeps } from "./sync";

function deps(fetchPage: EnrichmentSyncDeps["source"]["fetchPage"]): EnrichmentSyncDeps {
  return {
    source: { fetchPage },
    staging: new MemoryEnrichmentStagingStore(),
    cursors: new MemoryEnrichmentCursorStore(),
    alerts: new MemoryEnrichmentAlerts(),
    logger: silentLogger,
    pageSize: 10,
    maxPagesPerRun: 5,
  };
}

describe("createEnrichmentSyncTick", () => {
  it("does nothing while the connection is disabled", async () => {
    const tick = createEnrichmentSyncTick({ sync: null });
    expect(await tick()).toEqual({ status: "disabled" });
  });

  it("resolves instead of throwing when Ads Management is down, so BullMQ never retries it", async () => {
    const sync = deps(() => Promise.reject(new AdsManagementError("UNAVAILABLE", "HTTP 503")));
    const tick = createEnrichmentSyncTick({ sync });
    await expect(tick()).resolves.toMatchObject({ status: "failed", code: "UNAVAILABLE" });
  });

  it("runs the sync under a single global lock and skips when another run holds it", async () => {
    const sync = deps(() => Promise.resolve(page([creative(1, "2026-12-13T01:00:00Z")])));
    const keys: string[] = [];
    const free: EnrichmentLock = {
      withLock: async (key, work) => {
        keys.push(key);
        return { acquired: true, value: await work(new AbortController().signal) };
      },
    };
    expect(await createEnrichmentSyncTick({ sync, lock: free })()).toMatchObject({ status: "synced", items: 1 });
    expect(keys).toEqual([ENRICHMENT_LOCK_KEY]);

    const busy: EnrichmentLock = { withLock: () => Promise.resolve({ acquired: false }) };
    expect(await createEnrichmentSyncTick({ sync, lock: busy })()).toEqual({ status: "skipped", reason: "locked" });
  });
});
