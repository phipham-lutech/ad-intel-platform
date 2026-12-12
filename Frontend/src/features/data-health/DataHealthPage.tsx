import { useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { parseFilters } from "../../components/filters";
import { formatClock } from "../../components/format";
import { PageHeader } from "../../components/PageHeader";

import { AlertsPanel } from "./AlertsPanel";
import { useAnomalyHolds, useGaps, useHealthAlerts, useTrackedAccounts } from "./api";
import { buildAlertRows, buildHeatmap, countByKind } from "./model";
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

  const listsReady = gaps.data !== undefined && holds.data !== undefined && alerts.data !== undefined;
  const accountList = accounts.data;
  const alertRows = useMemo(
    () =>
      gaps.data && holds.data && alerts.data
        ? buildAlertRows({ accounts: accountList ?? [], gaps: gaps.data, holds: holds.data, alerts: alerts.data })
        : [],
    [gaps.data, holds.data, alerts.data, accountList],
  );
  const counts = useMemo(() => countByKind(alertRows), [alertRows]);
  const updatedAt = Math.max(gaps.dataUpdatedAt, holds.dataUpdatedAt, alerts.dataUpdatedAt);
  const heatmap = useMemo(
    () =>
      gaps.data && holds.data && accountList
        ? buildHeatmap({ accounts: accountList, gaps: gaps.data, holds: holds.data, now: new Date(updatedAt) })
        : null,
    [gaps.data, holds.data, accountList, updatedAt],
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

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("title")} meta={[t("window"), ...(clock === null ? [] : [t("updated", { time: clock })])]} />
      <StatusStrip
        counts={listsReady ? counts : null}
        loading={listsStatus === "loading"}
        failed={listsStatus === "error"}
        errorCode={listsError}
        onRetry={refetchLists}
        activeKind={activeKind}
        onSelectKind={setActiveKind}
      />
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
