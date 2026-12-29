import { useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { parseFilters } from "../../components/filters";
import { formatClock } from "../../components/format";
import { PageHeader } from "../../components/PageHeader";

import { AlertsPanel } from "./AlertsPanel";
import {
  useAnomalyHolds,
  useFreshness,
  useGaps,
  useHealthAlerts,
  useHealthSummary,
  useReconciliationSummary,
  useTrackedAccounts,
} from "./api";
import { FreshnessPanel } from "./FreshnessPanel";
import {
  awaitedFreshness,
  buildAlertRows,
  buildFreshnessRows,
  buildHeatmap,
  countByKind,
  filterAlertsByPlatform,
  rateLimitWaits,
} from "./model";
import { StatusStrip } from "./StatusStrip";
import { SyncButtons } from "./SyncButtons";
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

  const summary = useHealthSummary(platform);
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
  // The lists stop at a page cap, so the totals come from the summary; the loaded rows only stand in until it answers.
  const loadedCounts = useMemo(() => countByKind(alertRows), [alertRows]);
  const counts = summary.data?.counts ?? loadedCounts;
  const summaryStatus = statusOf(summary);
  const updatedAt = Math.max(gaps.dataUpdatedAt, holds.dataUpdatedAt, alerts.dataUpdatedAt, freshness.dataUpdatedAt);
  const freshnessList = freshness.data?.items;
  const heatmap = useMemo(
    () =>
      gapList && holdList && accountList && freshnessList
        ? buildHeatmap({
            accounts: accountList,
            gaps: gapList,
            holds: holdList,
            freshness: freshnessList,
            now: new Date(updatedAt),
          })
        : null,
    [gapList, holdList, accountList, freshnessList, updatedAt],
  );
  const freshnessRows = useMemo(() => {
    if (!heatmap || !accountList || !freshnessList) return null;
    const gapHours = new Map(heatmap.rows.map((row) => [row.account.id, row.gapHours]));
    return buildFreshnessRows(awaitedFreshness(freshnessList, accountList, gapHours), updatedAt, gapHours);
  }, [heatmap, accountList, freshnessList, updatedAt]);

  const listsStatus = statusOf(gaps, holds, alerts);
  const heatmapStatus = statusOf(gaps, holds, accounts, freshness);
  const clock = updatedAt > 0 ? formatClock(new Date(updatedAt).toISOString()) : null;
  const listsError = errorCodeOf(gaps, holds, alerts);
  const refetchLists = (): void => {
    void Promise.all([summary.refetch(), gaps.refetch(), holds.refetch(), alerts.refetch()]);
  };
  const refetchHeatmap = (): void => {
    void Promise.all([gaps.refetch(), holds.refetch(), accounts.refetch(), freshness.refetch()]);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={t("title")}
          meta={[t("window"), t("heatmapWindow"), ...(clock === null ? [] : [t("updated", { time: clock })])]}
        />
        <SyncButtons rateLimited={rateLimitWaits(freshnessList ?? [], updatedAt)} />
      </div>
      <StatusStrip
        counts={summary.data?.counts ?? null}
        loading={summaryStatus === "loading"}
        failed={summaryStatus === "error"}
        errorCode={errorCodeOf(summary)}
        onRetry={refetchLists}
        activeKind={activeKind}
        onSelectKind={setActiveKind}
        reconciliation={
          reconciliation.data === undefined
            ? undefined
            : {
                lastRunAt: reconciliation.data.last_run_at,
                lastFailedAt: reconciliation.data.last_failed_at,
                lastError: reconciliation.data.last_error,
                suspectHours: reconciliation.data.suspect_hours,
              }
        }
      />
      {platform === "all" ? null : <p className="-mt-2 text-caption text-foreground-muted">{t("globalNote")}</p>}
      <FreshnessPanel rows={freshnessRows} status={heatmapStatus} onRetry={refetchHeatmap} />
      <AlertsPanel
        rows={alertRows}
        counts={counts}
        truncated={[gaps, holds, alerts].some((query) => query.data?.truncated === true)}
        status={listsStatus}
        errorCode={listsError}
        onRetry={refetchLists}
        activeKind={activeKind}
        onSelectKind={setActiveKind}
      />
      <WatermarkHeatmap
        heatmap={heatmap}
        status={heatmapStatus}
        onRetry={refetchHeatmap}
        waitsOf={(accountIds) =>
          rateLimitWaits(
            (freshnessList ?? []).filter((item) => accountIds.has(item.ad_account_id)),
            updatedAt,
          )
        }
      />
    </div>
  );
}
