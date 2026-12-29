import { randomUUID } from "node:crypto";

import type {
  AlertCounts,
  AlertFilter,
  AlertRecord,
  DataHealthRepository,
  FreshnessFilter,
  FreshnessRecord,
  GapFilter,
  GapRecord,
  HoldFilter,
  HoldRecord,
  HoldTransaction,
  ReconciliationSummaryRecord,
} from "../data-health.repository";
import type { HourSyncItem, ReconcileScope } from "../data-health.schemas";
import type { HoldEventPublisher } from "../hold-event.publisher";

export class MemoryHoldEvents implements HoldEventPublisher {
  readonly released: { hold: HoldRecord; releasedBy: string }[] = [];
  failNext = false;

  publishAnomalyReleased(hold: HoldRecord, releasedBy: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("redis down"));
    }
    this.released.push({ hold, releasedBy });
    return Promise.resolve();
  }
}

// In-memory stand-in for the Postgres repository: the same filters and ordering over plain arrays.
export class MemoryDataHealthStore {
  gaps: GapRecord[] = [];
  freshness: FreshnessRecord[] = [];
  holds: HoldRecord[] = [];
  alerts: (AlertRecord & { resolvedAt?: Date })[] = [];
  reconciliationRuns: { finishedAt: Date; status: "ok" | "failed"; error: string | null }[] = [];

  addHold(overrides: Partial<HoldRecord> = {}): HoldRecord {
    const hold: HoldRecord = {
      id: randomUUID(),
      platform: "meta",
      adAccountId: randomUUID(),
      reportingDate: "2026-12-12",
      reportingHour: 9,
      kind: "delivery",
      rule: "SPEND_SPIKE",
      observed: "5120.000000",
      baseline: "640.000000",
      status: "open",
      resolvedBy: null,
      createdAt: new Date("2026-12-13T02:15:00.000Z"),
      ...overrides,
    };
    this.holds.push(hold);
    return hold;
  }

  readonly repository: DataHealthRepository = {
    listGaps: (filter) => Promise.resolve(this.pageOf(this.filterGaps(filter), filter)),
    listFreshness: (filter) => Promise.resolve(this.pageOf(this.filterFreshness(filter), filter)),
    listHolds: (filter) => Promise.resolve(this.pageOf(this.filterHolds(filter), filter)),
    listAlerts: (filter) => Promise.resolve(this.pageOf(this.filterAlerts(filter), filter)),
    countOpen: (platform) => Promise.resolve(this.countOpen(platform)),
    transaction: (work) => this.transaction(work),
    reconciliationSummary: () => Promise.resolve(this.reconciliationSummary()),
    queueReconcile: (requestedBy, adAccountId, scope) => {
      if (this.reconcileQueued) return Promise.resolve(false);
      this.reconcileQueued = { requestedBy, adAccountId, scope };
      return Promise.resolve(true);
    },
    queueHourSync: (requestedBy, items) => {
      if (items.some((item) => this.unknownAccounts.has(item.ad_account_id))) return Promise.resolve(false);
      this.hourSyncs.push({ requestedBy, items: [...items] });
      return Promise.resolve(true);
    },
  };

  readonly unknownAccounts = new Set<string>();
  readonly hourSyncs: { requestedBy: string; items: HourSyncItem[] }[] = [];

  reconcileQueued: { requestedBy: string; adAccountId: string | null; scope: ReconcileScope } | null = null;

  private reconciliationSummary(): ReconciliationSummaryRecord {
    const newest = (status: "ok" | "failed") =>
      this.reconciliationRuns
        .filter((run) => run.status === status)
        .reduce<(typeof this.reconciliationRuns)[number] | undefined>(
          (latest, run) => (latest === undefined || run.finishedAt > latest.finishedAt ? run : latest),
          undefined,
        );
    const ok = newest("ok");
    const failed = newest("failed");
    const failedSinceOk = failed !== undefined && (ok === undefined || failed.finishedAt > ok.finishedAt);
    return {
      lastRunAt: ok?.finishedAt.toISOString() ?? null,
      lastFailedAt: failed?.finishedAt.toISOString() ?? null,
      lastError: failedSinceOk ? failed.error : null,
      suspectHours: 0,
    };
  }

  private pageOf<T>(rows: T[], page: { offset: number; limit: number }): T[] {
    return rows.slice(page.offset, page.offset + page.limit);
  }

  private filterGaps(filter: GapFilter): GapRecord[] {
    return this.gaps
      .filter((gap) => filter.platform === undefined || gap.platform === filter.platform)
      .filter((gap) => filter.adAccountId === undefined || gap.adAccountId === filter.adAccountId);
  }

  private filterFreshness(filter: FreshnessFilter): FreshnessRecord[] {
    return this.freshness
      .filter((row) => filter.platform === undefined || row.platform === filter.platform)
      .sort(
        (left, right) =>
          left.adAccountName.localeCompare(right.adAccountName) || (left.adAccountId < right.adAccountId ? -1 : 1),
      );
  }

  private filterHolds(filter: HoldFilter): HoldRecord[] {
    return this.holds
      .filter((hold) => hold.status === filter.status)
      .filter((hold) => filter.platform === undefined || hold.platform === filter.platform)
      .filter((hold) => filter.adAccountId === undefined || hold.adAccountId === filter.adAccountId)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
  }

  private filterAlerts(filter: AlertFilter): AlertRecord[] {
    return this.alerts
      .filter((alert) => alert.status === filter.status)
      .filter((alert) => filter.kind === undefined || alert.kind === filter.kind)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
  }

  private countOpen(platform: string | undefined): Partial<AlertCounts> {
    const counts: Partial<AlertCounts> = {
      gap: this.filterGaps({ platform, adAccountId: undefined, offset: 0, limit: 0 }).length,
      anomaly: this.filterHolds({ platform, adAccountId: undefined, status: "open", offset: 0, limit: 0 }).length,
    };
    for (const alert of this.alerts) {
      if (alert.status !== "open" || alert.kind === "gap" || alert.kind === "anomaly") continue;
      const tagged = alert.ref.platform;
      if (platform !== undefined && typeof tagged === "string" && tagged !== platform) continue;
      counts[alert.kind] = (counts[alert.kind] ?? 0) + 1;
    }
    return counts;
  }

  // Works on a copy and swaps it in on success, so a failed publish leaves no trace, as a rollback would.
  private async transaction<T>(work: (tx: HoldTransaction) => Promise<T>): Promise<T> {
    const holds = this.holds.map((hold) => ({ ...hold }));
    const alerts = this.alerts.map((alert) => ({ ...alert }));
    const tx: HoldTransaction = {
      lockHold: (id) => Promise.resolve(holds.find((hold) => hold.id === id) ?? null),
      markReleased: (id, userId) => {
        const index = holds.findIndex((hold) => hold.id === id);
        const current = holds[index];
        if (current === undefined) return Promise.reject(new Error("hold vanished"));
        const released: HoldRecord = { ...current, status: "released", resolvedBy: userId };
        holds[index] = released;
        return Promise.resolve(released);
      },
      resolveAnomalyAlerts: (holdId) => {
        for (const alert of alerts) {
          if (alert.kind === "anomaly" && alert.status === "open" && alert.ref.hold_id === holdId) {
            alert.status = "resolved";
          }
        }
        return Promise.resolve();
      },
    };
    const value = await work(tx);
    this.holds = holds;
    this.alerts = alerts;
    return value;
  }
}
