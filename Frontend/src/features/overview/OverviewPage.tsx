import { useTranslation } from "react-i18next";

import { useOverview } from "../../app/api";
import { ErrorState } from "../../components/ErrorState";
import { formatRangeCaption, resolveRange } from "../../components/filters";
import { KpiStrip } from "../../components/KpiStrip";
import { PageHeader } from "../../components/PageHeader";
import { useGlobalFilters } from "../campaigns/useGlobalFilters";

import { buildOverviewKpis, KPI_KEYS } from "./kpis";
import { LabelChangesPanel } from "./LabelChangesPanel";
import { PlatformPanel } from "./PlatformPanel";
import { SpendRoasPanel } from "./SpendRoasPanel";

import type { PanelStatus } from "../../components/ChartPanel";

export function OverviewPage() {
  const { t } = useTranslation("overview");
  const { t: tc } = useTranslation("common");
  const filters = useGlobalFilters();
  const overview = useOverview(filters);
  const data = overview.data;

  let status: PanelStatus = "ready";
  if (data === undefined) status = overview.isError ? "error" : "loading";

  const retry = (): void => {
    void overview.refetch();
  };

  const placeholders = KPI_KEYS.map((key) => ({ key, label: tc(`metric.${key}`), value: null }));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("title")}
        meta={[
          <span key="range" className="num">
            {formatRangeCaption(resolveRange(filters.range))}
          </span>,
          t("meta.timezone"),
          t("meta.currency"),
        ]}
      />
      {status === "error" ? (
        <div className="rounded-panel border border-border bg-surface">
          <ErrorState onRetry={retry} />
        </div>
      ) : (
        <KpiStrip
          ariaLabel={t("kpi.group")}
          loading={status === "loading"}
          items={data ? buildOverviewKpis(data.kpis, t, tc) : placeholders}
        />
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <SpendRoasPanel daily={data?.daily ?? []} status={status} onRetry={retry} />
        <PlatformPanel platforms={data?.by_platform ?? []} status={status} onRetry={retry} />
      </div>
      <LabelChangesPanel changes={data?.recent_label_changes ?? []} status={status} onRetry={retry} />
    </div>
  );
}
