import { Body, Controller, HttpStatus, Param, Query } from "@nestjs/common";

import { DataHealthService } from "./data-health.service";
import { ContractTag, Endpoint } from "../../openapi/contract/endpoint";
import {
  AnomalyHold,
  AnomalyHoldPage,
  AnomalyHoldQuery,
  DataHealthAlertPage,
  DataHealthAlertQuery,
  DataHealthQuery,
  DataHealthSummary,
  DataHealthSummaryQuery,
  FreshnessPage,
  GapPage,
  HourSyncQueued,
  HourSyncRequest,
  ReconcileQueued,
  ReconcileRequest,
  ReconciliationSummary,
} from "../../openapi/contract/operations.contract";
import { Audit } from "../iam/audit/audit.context";
import { RequirePermission } from "../iam/rbac/access.decorators";
import { CurrentAccess } from "../iam/rbac/current-access";

import type {
  AlertView,
  FreshnessView,
  GapView,
  HoldView,
  ReconciliationSummaryView,
  SummaryView,
} from "./data-health.service";
import type { OffsetPage } from "./offset-cursor";
import type { AuditRecorder } from "../iam/audit/audit.context";
import type { AccessContext } from "../iam/rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("data-health")
@Controller("data-health")
export class DataHealthController {
  constructor(private readonly health: DataHealthService) {}

  @RequirePermission("data_health.view")
  @Endpoint.get("summary", {
    operationId: "getDataHealthSummary",
    summary: "Open count of every alert kind",
    response: DataHealthSummary,
  })
  summary(@Query() query: DataHealthSummaryQuery): Promise<SummaryView> {
    return this.health.summary(query);
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("gaps", { operationId: "listGaps", summary: "Missing or retrying hours", response: GapPage })
  listGaps(@Query() query: DataHealthQuery): Promise<OffsetPage<GapView>> {
    return this.health.listGaps(query);
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("freshness", {
    operationId: "listFreshness",
    summary: "Newest successful delivery hour and sync time per tracked Ad Account",
    response: FreshnessPage,
  })
  listFreshness(@Query() query: DataHealthQuery): Promise<OffsetPage<FreshnessView>> {
    return this.health.listFreshness(query);
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("anomaly-holds", {
    operationId: "listAnomalyHolds",
    summary: "Anomaly Holds",
    response: AnomalyHoldPage,
  })
  listAnomalyHolds(@Query() query: AnomalyHoldQuery): Promise<OffsetPage<HoldView>> {
    return this.health.listHolds(query);
  }

  @RequirePermission("data_health.release_hold")
  @Endpoint.post("anomaly-holds/:id/release", {
    operationId: "releaseAnomalyHold",
    summary: "Release an Anomaly Hold",
    response: AnomalyHold,
    status: HttpStatus.OK,
    params: ID_PARAM,
  })
  releaseAnomalyHold(
    @Param("id") id: string,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<HoldView> {
    return this.health.release(id, access.userId, audit);
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("reconciliation", {
    operationId: "getReconciliationSummary",
    summary: "Last reconciliation run and suspect hours",
    response: ReconciliationSummary,
  })
  reconciliationSummary(): Promise<ReconciliationSummaryView> {
    return this.health.reconciliationSummary();
  }

  @RequirePermission("data_health.run_backfill")
  @Endpoint.post("reconcile", {
    operationId: "runReconciliation",
    summary: "Run the reconciliation now",
    response: ReconcileQueued,
    status: HttpStatus.ACCEPTED,
  })
  requestReconcile(
    @Body() body: ReconcileRequest,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<{ status: "queued" }> {
    return this.health.requestReconcile(body, access.userId, audit);
  }

  @RequirePermission("data_health.run_backfill")
  @Endpoint.post("sync-hours", {
    operationId: "syncHours",
    summary: "Pull the picked hours again now",
    response: HourSyncQueued,
    status: HttpStatus.ACCEPTED,
  })
  requestHourSync(
    @Body() body: HourSyncRequest,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<{ status: "queued" }> {
    return this.health.requestHourSync(body, access.userId, audit);
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("alerts", { operationId: "listDataHealthAlerts", summary: "Alerts", response: DataHealthAlertPage })
  listAlerts(@Query() query: DataHealthAlertQuery): Promise<OffsetPage<AlertView>> {
    return this.health.listAlerts(query);
  }
}
