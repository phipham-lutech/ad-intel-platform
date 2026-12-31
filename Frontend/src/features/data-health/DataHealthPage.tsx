import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { useUrlFilters } from "../../app/urlFilters";
import { Button } from "../../components/Button";
import { DEFAULT_FILTERS, PLATFORM_VALUES } from "../../components/filters";
import { formatClock } from "../../components/format";
import { PageHeader } from "../../components/PageHeader";
import { SelectField } from "../../components/SelectField";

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
import { HealthIssues } from "./HealthIssues";
import { KeyUsagePanel } from "./KeyUsagePanel";
import {
  awaitedFreshness,
  buildAlertRows,
  buildFreshnessRows,
  buildHeatmap,
  countByKind,
  filterAlertsByPlatform,
  rateLimitWaits,
} from "./model";
import { SyncButtons } from "./SyncButtons";
import { WatermarkHeatmap } from "./WatermarkHeatmap";

import type { AlertKind } from "./model";
import type { UseQueryResult } from "@tanstack/react-query";

const ALERTS_ID = "data-health-alerts";

const SECTIONS = ["issues", "heatmap", "freshness", "keys", "alerts"] as const;
type Section = (typeof SECTIONS)[number];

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
  const { t: tc } = useTranslation("components");
  const { filters, setFilters } = useUrlFilters();
  const { platform } = filters;
  const [activeKind, setActiveKind] = useState<AlertKind | null>(null);
  const [openSections, setOpenSections] = useState<ReadonlySet<Section>>(new Set<Section>(["issues"]));

  const setSection = (section: Section, open: boolean): void => {
    setOpenSections((current) => {
      const next = new Set(current);
      if (open) next.add(section);
      else next.delete(section);
      return next;
    });
  };
  const accordion = (section: Section) => ({
    open: openSections.has(section),
    onOpenChange: (open: boolean) => {
      setSection(section, open);
    },
  });
  const allOpen = openSections.size === SECTIONS.length;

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
    const awaited = awaitedFreshness(freshnessList, accountList, gapHours);
    return buildFreshnessRows(awaited, updatedAt, gapHours, accountList);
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

  // The alerts are the last section, so picking a signal also brings its rows into view.
  const showAlertsOf = (kind: AlertKind | null): void => {
    if (kind === null) {
      setActiveKind(null);
      return;
    }
    // The section must be open on the page before it can be scrolled to.
    flushSync(() => {
      setActiveKind(kind);
      setSection("alerts", true);
    });
    document.getElementById(ALERTS_ID)?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title={t("title")}
        meta={[t("window"), t("heatmapWindow"), ...(clock === null ? [] : [t("updated", { time: clock })])]}
        actions={<SyncButtons rateLimited={rateLimitWaits(freshnessList ?? [], updatedAt)} />}
      />
      <div className="-mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SelectField
          label={tc("filters.platform")}
          value={platform}
          options={PLATFORM_VALUES.map((value) => ({
            value,
            label: value === DEFAULT_FILTERS.platform ? tc("filters.allPlatforms") : tc(`filters.${value}`),
          }))}
          active={platform !== DEFAULT_FILTERS.platform}
          onChange={(next) => {
            setFilters({ ...filters, platform: PLATFORM_VALUES.find((value) => value === next) ?? platform });
          }}
        />
        {platform === DEFAULT_FILTERS.platform ? null : (
          <p className="text-label font-normal text-foreground-muted">{t("globalNote")}</p>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          onClick={() => {
            setOpenSections(new Set(allOpen ? [] : SECTIONS));
          }}
        >
          {allOpen ? t("section.closeAll") : t("section.openAll")}
        </Button>
      </div>
      <div>
        <HealthIssues
          {...accordion("issues")}
          counts={summary.data?.counts ?? null}
          loading={summaryStatus === "loading"}
          failed={summaryStatus === "error"}
          errorCode={errorCodeOf(summary)}
          onRetry={refetchLists}
          activeKind={activeKind}
          onSelectKind={showAlertsOf}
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
        <WatermarkHeatmap
          {...accordion("heatmap")}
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
        <FreshnessPanel
          rows={freshnessRows}
          status={heatmapStatus}
          onRetry={refetchHeatmap}
          {...accordion("freshness")}
        />
        <KeyUsagePanel platform={platform} {...accordion("keys")} />
        <AlertsPanel
          {...accordion("alerts")}
          id={ALERTS_ID}
          rows={alertRows}
          counts={counts}
          truncated={[gaps, holds, alerts].some((query) => query.data?.truncated === true)}
          status={listsStatus}
          errorCode={listsError}
          onRetry={refetchLists}
          activeKind={activeKind}
          onSelectKind={setActiveKind}
        />
      </div>
    </div>
  );
}
