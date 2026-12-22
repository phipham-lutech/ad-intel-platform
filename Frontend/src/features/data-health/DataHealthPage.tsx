import { useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { parseFilters } from "../../components/filters";
import { formatClock } from "../../components/format";
import { PageHeader } from "../../components/PageHeader";

import { AlertsPanel } from "./AlertsPanel";
import {
  MAX_PAGES,
  PAGE_LIMIT,
  useAnomalyHolds,
  useFreshness,
  useGaps,
  useHealthAlerts,
  useReconciliationSummary,
  useTrackedAccounts,
} from "./api";
import { FreshnessPanel } from "./FreshnessPanel";
import {
  buildAlertRows,
  buildFreshnessRows,
  buildHeatmap,
  countByKind,
  filterAlertsByPlatform,
  partialKinds,
} from "./model";
import { RunReconcileButton } from "./RunReconcileButton";
import { StatusStrip } from "./StatusStrip";
import { WatermarkHeatmap } from "./WatermarkHeatmap";

import type { AlertKind } from "./model";
import type { UseQueryResult } from "@tanstack/react-query";

type PanelStatus = "ready" | "loading" | "error";

const statusOf = (...queries: UseQueryResult[]): PanelStatus => {
  if (queries.some((query) => query.isError && query.data === undefined)) return "error";
  if (queries.some((query) => query.data === undefined)) return "loading";
  return "ready";
};

const errorCodeOf = (...queries: UseQueryResult[]): string | undefined => {
  for (const query of queries) {
    const error: unknown = query.error;
    if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
      return error.code;
    }
  }
  return undefined;
};

export function DataHealthPage() {
  const { t } = useTranslation("data-health");
  const search: Record<string, unknown> = useSearch({ strict: false });
  const { platform } = parseFilters(search);
  const [activeKind, setActiveKind] = useState<AlertKind | null>(null);

  const gaps = useGaps(platform);
  const holds = useAnomalyHolds(platform);
  const alerts = useHealthAlerts();
  const accounts = useTrackedAccounts(platform);
  const reconciliation = useReconciliationSummary();
  const freshness = useFreshness(platform);

  const gapList = gaps.data?.items;
  const holdList = holds.data?.items;
  const alertList = alerts.data?.items;
  const accountList = accounts.data?.items;
  const listsReady = gapList !== undefined && holdList !== undefined && alertList !== undefined;
  const alertRows = useMemo(
    () =>
      gapList && holdList && alertList
        ? buildAlertRows({
            accounts: accountList ?? [],
            gaps: gapList,
            holds: holdList,
            alerts: filterAlertsByPlatform(alertList, platform),
          })
        : [],
    [gapList, holdList, alertList, accountList, platform],
  );
  const counts = useMemo(() => countByKind(alertRows), [alertRows]);
  const partial = useMemo(
    () =>
      partialKinds({
        gaps: gaps.data?.truncated ?? false,
        holds: holds.data?.truncated ?? false,
        alerts: alerts.data?.truncated ?? false,
      }),
    [gaps.data?.truncated, holds.data?.truncated, alerts.data?.truncated],
  );
  const updatedAt = Math.max(gaps.dataUpdatedAt, holds.dataUpdatedAt, alerts.dataUpdatedAt, freshness.dataUpdatedAt);
  const freshnessRows = useMemo(
    () => (freshness.data ? buildFreshnessRows(freshness.data.items, updatedAt) : null),
    [freshness.data, updatedAt],
  );
  const heatmap = useMemo(
    () =>
      gapList && holdList && accountList
        ? buildHeatmap({ accounts: accountList, gaps: gapList, holds: holdList, now: new Date(updatedAt) })
        : null,
    [gapList, holdList, accountList, updatedAt],
  );

  const listsStatus = statusOf(gaps, holds, alerts);
  const heatmapStatus = statusOf(gaps, holds, accounts);
  const clock = updatedAt > 0 ? formatClock(new Date(updatedAt).toISOString()) : null;
  const listsError = errorCodeOf(gaps, holds, alerts);
  const refetchLists = (): void => {
    void Promise.all([gaps.refetch(), holds.refetch(), alerts.refetch()]);
  };
  const refetchHeatmap = (): void => {
    void Promise.all([gaps.refetch(), holds.refetch(), accounts.refetch()]);
  };
  const freshnessStatus = statusOf(freshness);
  const refetchFreshness = (): void => {
    void freshness.refetch();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={t("title")}
          meta={[t("window"), t("heatmapWindow"), ...(clock === null ? [] : [t("updated", { time: clock })])]}
        />
        <RunReconcileButton />
      </div>
      <StatusStrip
        counts={listsReady ? counts : null}
        partial={partial}
        partialLimit={PAGE_LIMIT * MAX_PAGES}
        loading={listsStatus === "loading"}
        failed={listsStatus === "error"}
        errorCode={listsError}
        onRetry={refetchLists}
        activeKind={activeKind}
        onSelectKind={setActiveKind}
        reconciliation={reconciliation.data === undefined
          ? undefined
          : { lastRunAt: reconciliation.data.last_run_at, suspectHours: reconciliation.data.suspect_hours }}
      />
      {platform === "all" ? null : <p className="-mt-2 text-caption text-foreground-muted">{t("globalNote")}</p>}
      <FreshnessPanel rows={freshnessRows} status={freshnessStatus} onRetry={refetchFreshness} />
      <AlertsPanel
        rows={alertRows}
        counts={counts}
        status={listsStatus}
        errorCode={listsError}
        onRetry={refetchLists}
        activeKind={activeKind}
        onSelectKind={setActiveKind}
      />
      <WatermarkHeatmap heatmap={heatmap} status={heatmapStatus} onRetry={refetchHeatmap} />
    </div>
  );
}
