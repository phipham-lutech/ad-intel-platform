import { MemoryEnrichmentAlerts } from "./alerts";
import { AdsManagementError, type EnrichmentPageRequest, type EnrichmentSource } from "./client";
import { MemoryEnrichmentCursorStore } from "./cursor-store";
import { MemoryEnrichmentStagingStore } from "./staging-store";
import { runEnrichmentSync, type EnrichmentSyncDeps } from "./sync";
import { creative, page } from "./testing/fixture";

import type { EnrichmentCreativesPage } from "./client";
import type { EnrichmentCursorState, SyncLogger } from "./ports";

type Step = EnrichmentCreativesPage | Error;

class ScriptedSource implements EnrichmentSource {
  readonly requests: EnrichmentPageRequest[] = [];

  constructor(private readonly steps: Step[]) {}

  fetchPage(request: EnrichmentPageRequest): Promise<EnrichmentCreativesPage> {
    this.requests.push(request);
    const step = this.steps.shift();
    if (!step) {
      return Promise.reject(new Error("no scripted step left"));
    }
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
  }
}

const logs: string[] = [];
const logger: SyncLogger = { info: (m) => logs.push(m), warn: (m) => logs.push(m) };

function setup(steps: Step[], state: EnrichmentCursorState = { updatedSince: null }, maxPagesPerRun = 10) {
  const source = new ScriptedSource(steps);
  const staging = new MemoryEnrichmentStagingStore();
  const cursors = new MemoryEnrichmentCursorStore(state);
  const alerts = new MemoryEnrichmentAlerts();
  const deps: EnrichmentSyncDeps = { source, staging, cursors, alerts, logger, pageSize: 2, maxPagesPerRun };
  return { source, staging, cursors, alerts, deps };
}

beforeEach(() => {
  logs.length = 0;
});

describe("runEnrichmentSync", () => {
  it("stages a contract page and moves updated_since to the newest updated_at", async () => {
    const { deps, staging, cursors, alerts } = setup([
      page([creative(1, "2026-12-13T01:00:00Z"), creative(2, "2026-12-13T02:00:00Z")]),
    ]);
    const outcome = await runEnrichmentSync(deps);
    expect(outcome).toEqual({
      status: "synced",
      pages: 1,
      items: 2,
      changed: 2,
      complete: true,
      updatedSince: "2026-12-13T02:00:00Z",
    });
    expect([...staging.rows.keys()]).toHaveLength(2);
    expect(cursors.state).toEqual({ updatedSince: "2026-12-13T02:00:00Z" });
    expect(alerts.open).toBe(false);
  });

  it("keeps the run's starting updated_since on every page and persists only the newest value", async () => {
    const { deps, source, staging, cursors } = setup(
      [page([creative(1, "2026-12-13T01:00:00Z")], "c2"), page([creative(2, "2026-12-13T03:00:00+07:00")])],
      { updatedSince: "2026-12-12T00:00:00Z" },
    );
    await runEnrichmentSync(deps);
    expect(source.requests).toEqual([
      { updatedSince: "2026-12-12T00:00:00Z", cursor: null, limit: 2 },
      { updatedSince: "2026-12-12T00:00:00Z", cursor: "c2", limit: 2 },
    ]);
    expect(staging.rows.size).toBe(2);
    expect(cursors.state.updatedSince).toBe("2026-12-13T01:00:00Z");
  });

  it("compares updated_at by instant, not by text, across offsets", async () => {
    const { deps, cursors } = setup([
      page([creative(1, "2026-12-13T08:00:00+07:00"), creative(2, "2026-12-13T02:00:00Z")]),
    ]);
    await runEnrichmentSync(deps);
    expect(cursors.state.updatedSince).toBe("2026-12-13T02:00:00Z");
  });

  it("is idempotent: the re-fetched boundary item is not counted as changed", async () => {
    const item = creative(1, "2026-12-13T01:00:00Z");
    const { deps, staging } = setup([page([item]), page([item])]);
    await runEnrichmentSync(deps);
    const second = await runEnrichmentSync(deps);
    expect(second).toMatchObject({ status: "synced", changed: 0 });
    expect(staging.rows.size).toBe(1);
  });

  it("raises enrichment_down once and ends the run when Ads Management is down", async () => {
    const { deps, source, alerts, cursors, staging } = setup([new AdsManagementError("UNAVAILABLE", "HTTP 503")]);
    const outcome = await runEnrichmentSync(deps);
    expect(outcome).toEqual({ status: "failed", code: "UNAVAILABLE", pages: 0, items: 0 });
    expect(source.requests).toHaveLength(1);
    expect(alerts.open).toBe(true);
    expect(cursors.saves).toBe(0);
    expect(staging.rows.size).toBe(0);
    expect(logs.join("\n")).toMatch(/enrichment-sync failed: UNAVAILABLE: HTTP 503/);
  });

  it("keeps the progress of pages staged before a failure", async () => {
    const { deps, cursors, staging, alerts } = setup([
      page([creative(1, "2026-12-13T01:00:00Z")], "c2"),
      new AdsManagementError("UNAVAILABLE", "HTTP 502"),
    ]);
    const outcome = await runEnrichmentSync(deps);
    expect(outcome).toMatchObject({ status: "failed", pages: 1, items: 1 });
    expect(staging.rows.size).toBe(1);
    expect(cursors.state.updatedSince).toBe("2026-12-13T01:00:00Z");
    expect(alerts.open).toBe(true);
  });

  it("resolves the alert on the next successful run", async () => {
    const { deps, alerts } = setup([new AdsManagementError("UNAVAILABLE", "HTTP 503"), page([])]);
    await runEnrichmentSync(deps);
    expect(alerts.open).toBe(true);
    await runEnrichmentSync(deps);
    expect(alerts.open).toBe(false);
    expect(alerts.resolved).toBe(1);
  });

  it("alerts on a contract violation", async () => {
    const violation = setup([new AdsManagementError("INVALID_RESPONSE", "contract enrichment-creatives.v1 violated")]);
    expect(await runEnrichmentSync(violation.deps)).toMatchObject({ status: "failed", code: "INVALID_RESPONSE" });
    expect(violation.alerts.open).toBe(true);
  });

  it("does not report a local store failure as Ads Management being down", async () => {
    const broken = setup([page([creative(1, "2026-12-13T01:00:00Z")])]);
    broken.staging.upsertMany = () => Promise.reject(new Error("db down"));
    expect(await runEnrichmentSync(broken.deps)).toMatchObject({ status: "failed", code: "STORE_ERROR" });
    expect(broken.alerts.raised).toBe(0);
    expect(broken.cursors.saves).toBe(0);
    expect(logs.join("\n")).toMatch(/local store error/);
  });

  it("does not throw when the alert itself cannot be written", async () => {
    const { deps, alerts } = setup([new AdsManagementError("UNAVAILABLE", "HTTP 500")]);
    alerts.raise = () => Promise.reject(new Error("db down"));
    await expect(runEnrichmentSync(deps)).resolves.toMatchObject({ status: "failed" });
    expect(logs.join("\n")).toMatch(/could not raise/);
  });

  it("reports a refused key, and only that failure, to the credential", async () => {
    const connection = { rejected: jest.fn(() => Promise.resolve()), accepted: jest.fn(() => Promise.resolve()) };
    const { deps } = setup([
      new AdsManagementError("UNAVAILABLE", "HTTP 503"),
      new AdsManagementError("UNAUTHORIZED", "HTTP 401"),
      page([]),
    ]);
    await runEnrichmentSync({ ...deps, connection });
    expect(connection.rejected).not.toHaveBeenCalled();
    await runEnrichmentSync({ ...deps, connection });
    expect(connection.rejected).toHaveBeenCalledWith("UNAUTHORIZED");
    expect(connection.accepted).not.toHaveBeenCalled();
    await runEnrichmentSync({ ...deps, connection });
    expect(connection.accepted).toHaveBeenCalledTimes(1);
  });

  it("stops at the page budget and continues from the stored updated_since next run", async () => {
    const { deps, source } = setup(
      [
        page([creative(1, "2026-12-13T01:00:00Z")], "c2"),
        page([creative(2, "2026-12-13T02:00:00Z")], "c3"),
        page([creative(3, "2026-12-13T03:00:00Z")]),
      ],
      { updatedSince: null },
      2,
    );
    expect(await runEnrichmentSync(deps)).toMatchObject({ status: "synced", pages: 2, complete: false });
    expect(await runEnrichmentSync(deps)).toMatchObject({ status: "synced", pages: 1, complete: true });
    expect(source.requests[2]).toEqual({ updatedSince: "2026-12-13T02:00:00Z", cursor: null, limit: 2 });
  });

  it("fails instead of looping when next_cursor does not advance", async () => {
    const { deps, source } = setup([page([], "same"), page([], "same")]);
    expect(await runEnrichmentSync(deps)).toMatchObject({ status: "failed", code: "INVALID_RESPONSE", pages: 2 });
    expect(source.requests).toHaveLength(2);
  });

  it("returns aborted without an alert when the run is cancelled", async () => {
    const { deps, alerts } = setup([page([])]);
    const controller = new AbortController();
    controller.abort();
    expect(await runEnrichmentSync(deps, controller.signal)).toEqual({ status: "aborted" });
    expect(alerts.raised).toBe(0);
  });
});
