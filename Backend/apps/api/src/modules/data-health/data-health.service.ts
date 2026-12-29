import { Inject, Injectable } from "@nestjs/common";

import { dataHealthErrors } from "./data-health.errors";
import { ALERT_KINDS, DATA_HEALTH_REPOSITORY } from "./data-health.repository";
import {
  alertQuerySchema,
  freshnessQuerySchema,
  gapQuerySchema,
  holdQuerySchema,
  hourSyncRequestSchema,
  reconcileRequestSchema,
  summaryQuerySchema,
} from "./data-health.schemas";
import { HOLD_EVENT_PUBLISHER } from "./hold-event.publisher";
import { decodeCursor, toPage } from "./offset-cursor";
import { reportingToday } from "../analytics/analytics.queries";
import { parseId } from "../connections/connections.schemas";
import { parseBody } from "../iam/auth/auth.schemas";

import type {
  AlertCounts,
  AlertRecord,
  DataHealthRepository,
  FreshnessRecord,
  GapRecord,
  HoldRecord,
  PullBlock,
} from "./data-health.repository";
import type { HoldEventPublisher } from "./hold-event.publisher";
import type { OffsetPage } from "./offset-cursor";
import type { AuditRecorder } from "../iam/audit/audit.context";

export interface GapView {
  platform: string;
  ad_account_id: string;
  ad_account_name: string;
  reporting_date: string;
  reporting_hour: number;
  kind: string;
  status: "pending" | "gap_retrying";
  last_synced_at: string | null;
}

export interface FreshnessView {
  platform: string;
  ad_account_id: string;
  ad_account_name: string;
  latest_ok_date: string | null;
  latest_ok_hour: number | null;
  last_synced_at: string | null;
  rate_limited_until: string | null;
  pull_blocked_by: PullBlock | null;
}

export interface HoldView {
  id: string;
  platform: string;
  ad_account_id: string;
  reporting_date: string;
  reporting_hour: number;
  rule: string;
  observed: string;
  baseline: string;
  status: "open" | "released";
  resolved_by: string | null;
  created_at: string;
}

export interface ReconciliationSummaryView {
  readonly last_run_at: string | null;
  readonly last_failed_at: string | null;
  readonly last_error: string | null;
  readonly suspect_hours: number;
}

export interface AlertView {
  id: string;
  kind: AlertRecord["kind"];
  ref: Record<string, unknown>;
  status: "open" | "resolved";
  created_at: string;
}

export interface SummaryView {
  counts: AlertCounts;
}

const PERMISSION = "data_health.release_hold";
const RUN_BACKFILL_PERMISSION = "data_health.run_backfill";

function toGap(record: GapRecord): GapView {
  return {
    platform: record.platform,
    ad_account_id: record.adAccountId,
    ad_account_name: record.adAccountName,
    reporting_date: record.reportingDate,
    reporting_hour: record.reportingHour,
    kind: record.kind,
    status: record.status,
    last_synced_at: record.lastSyncedAt === null ? null : record.lastSyncedAt.toISOString(),
  };
}

function toFreshness(record: FreshnessRecord): FreshnessView {
  return {
    platform: record.platform,
    ad_account_id: record.adAccountId,
    ad_account_name: record.adAccountName,
    latest_ok_date: record.latestOkDate,
    latest_ok_hour: record.latestOkHour,
    last_synced_at: record.lastSyncedAt === null ? null : record.lastSyncedAt.toISOString(),
    rate_limited_until: record.rateLimitedUntil === null ? null : record.rateLimitedUntil.toISOString(),
    pull_blocked_by: record.pullBlockedBy,
  };
}

export function toHold(record: HoldRecord): HoldView {
  return {
    id: record.id,
    platform: record.platform,
    ad_account_id: record.adAccountId,
    reporting_date: record.reportingDate,
    reporting_hour: record.reportingHour,
    rule: record.rule,
    observed: record.observed,
    baseline: record.baseline,
    status: record.status,
    resolved_by: record.resolvedBy,
    created_at: record.createdAt.toISOString(),
  };
}

function toAlert(record: AlertRecord): AlertView {
  return {
    id: record.id,
    kind: record.kind,
    ref: record.ref,
    status: record.status,
    created_at: record.createdAt.toISOString(),
  };
}

@Injectable()
export class DataHealthService {
  constructor(
    @Inject(DATA_HEALTH_REPOSITORY) private readonly repository: DataHealthRepository,
    @Inject(HOLD_EVENT_PUBLISHER) private readonly events: HoldEventPublisher,
  ) {}

  async listGaps(rawQuery: unknown): Promise<OffsetPage<GapView>> {
    const query = parseBody(gapQuerySchema, rawQuery);
    const offset = decodeCursor(query.cursor);
    const rows = await this.repository.listGaps({
      platform: query.platform,
      adAccountId: query.ad_account_id,
      offset,
      limit: query.limit + 1,
    });
    return toPage(rows, offset, query.limit, toGap);
  }

  async listFreshness(rawQuery: unknown): Promise<OffsetPage<FreshnessView>> {
    const query = parseBody(freshnessQuerySchema, rawQuery);
    const offset = decodeCursor(query.cursor);
    const rows = await this.repository.listFreshness({
      platform: query.platform,
      offset,
      limit: query.limit + 1,
    });
    return toPage(rows, offset, query.limit, toFreshness);
  }

  async listHolds(rawQuery: unknown): Promise<OffsetPage<HoldView>> {
    const query = parseBody(holdQuerySchema, rawQuery);
    const offset = decodeCursor(query.cursor);
    const rows = await this.repository.listHolds({
      platform: query.platform,
      adAccountId: query.ad_account_id,
      status: query.status,
      offset,
      limit: query.limit + 1,
    });
    return toPage(rows, offset, query.limit, toHold);
  }

  async listAlerts(rawQuery: unknown): Promise<OffsetPage<AlertView>> {
    const query = parseBody(alertQuerySchema, rawQuery);
    const offset = decodeCursor(query.cursor);
    const rows = await this.repository.listAlerts({
      kind: query.kind,
      status: query.status,
      offset,
      limit: query.limit + 1,
    });
    return toPage(rows, offset, query.limit, toAlert);
  }

  // Exact open counts per kind, so the page never has to count a list it may only have loaded in part.
  async summary(rawQuery: unknown): Promise<SummaryView> {
    const query = parseBody(summaryQuerySchema, rawQuery);
    const found = await this.repository.countOpen(query.platform);
    const counts = Object.fromEntries(ALERT_KINDS.map((kind) => [kind, found[kind] ?? 0])) as AlertCounts;
    return { counts };
  }

  async reconciliationSummary(): Promise<ReconciliationSummaryView> {
    const summary = await this.repository.reconciliationSummary();
    return {
      last_run_at: summary.lastRunAt,
      last_failed_at: summary.lastFailedAt,
      last_error: summary.lastError,
      suspect_hours: summary.suspectHours,
    };
  }

  // Asks the worker to run the reconciliation now. One request at a time: a second click while one is queued or running
  // gets a conflict, and the audit records only the request that was accepted.
  async requestReconcile(input: unknown, userId: string, audit: AuditRecorder): Promise<{ status: "queued" }> {
    const body = parseBody(reconcileRequestSchema, input ?? {});
    const adAccountId = body.adAccountId ?? null;
    const queued = await this.repository.queueReconcile(userId, adAccountId, body.scope);
    if (!queued) throw dataHealthErrors.reconcileAlreadyQueued();
    audit({
      permission: RUN_BACKFILL_PERMISSION,
      entityId: adAccountId ?? "all",
      before: null,
      after: { status: "queued", scope: body.scope },
    });
    return { status: "queued" };
  }

  // Asks the scheduler to pull the picked hours now. Unlike the reconciliation, any number of these may be open.
  async requestHourSync(input: unknown, userId: string, audit: AuditRecorder): Promise<{ status: "queued" }> {
    const { items } = parseBody(hourSyncRequestSchema(reportingToday(new Date())), input ?? {});
    const queued = await this.repository.queueHourSync(userId, items);
    if (!queued) throw dataHealthErrors.adAccountNotFound();
    const accounts = new Set(items.map((item) => item.ad_account_id));
    audit({
      permission: RUN_BACKFILL_PERMISSION,
      entityId: accounts.size === 1 ? [...accounts].join() : "picked",
      before: null,
      after: { status: "queued", items },
    });
    return { status: "queued" };
  }

  // The hold, its anomaly alerts and the anomaly.released event change together: a failed publish rolls the release
  // back, so a hold never reads as released while data-core was not told.
  async release(id: string, userId: string, audit: AuditRecorder): Promise<HoldView> {
    const holdId = parseId(id, "id");
    const { before, after } = await this.repository.transaction(async (tx) => {
      const held = await tx.lockHold(holdId);
      if (held === null) throw dataHealthErrors.holdNotFound();
      if (held.status !== "open") throw dataHealthErrors.holdAlreadyReleased();
      const released = await tx.markReleased(holdId, userId);
      await tx.resolveAnomalyAlerts(holdId);
      await this.events.publishAnomalyReleased(released, userId);
      return { before: held, after: released };
    });
    audit({ permission: PERMISSION, entityId: holdId, before: toHold(before), after: toHold(after) });
    return toHold(after);
  }
}
