import { useTranslation } from "react-i18next";

import { useApps, useOverview } from "../../app/api";
import { useUrlFilters } from "../../app/urlFilters";
import { ErrorState } from "../../components/ErrorState";
import { KpiStrip } from "../../components/KpiStrip";
import { ListToolbar } from "../../components/ListToolbar";
import { PageHeader } from "../../components/PageHeader";

import { buildOverviewKpis, KPI_KEYS } from "./kpis";
import { LabelChangesPanel } from "./LabelChangesPanel";
import { PlatformPanel } from "./PlatformPanel";
import { SpendRoasPanel } from "./SpendRoasPanel";

import type { PanelStatus } from "../../components/ChartPanel";

export function OverviewPage() {
  const { t } = useTranslation("overview");
  const { t: tc } = useTranslation("common");
  const apps = useApps();
  const { filters, setFilters, clear } = useUrlFilters();
  const overview = useOverview(filters);
  const data = overview.data;

  let status: PanelStatus = "ready";
  if (data === undefined) status = overview.isError ? "error" : "loading";

  const retry = (): void => {
    void overview.refetch();
  };

  const placeholders = KPI_KEYS.map((key) => ({ key, label: tc(`metric.${key}`), value: null }));

  return (
    <div className="flex flex-col gap-7">
      <PageHeader title={t("title")} meta={[t("meta.timezone"), t("meta.currency")]} />
      <ListToolbar
        ariaLabel={t("toolbar.group")}
        filters={filters}
        onFiltersChange={setFilters}
        apps={apps.data ?? []}
        onClear={clear}
        className="-mt-1"
      />
      <div className="flex flex-col gap-5">
        {status === "error" ? (
          <ErrorState onRetry={retry} />
        ) : (
          <KpiStrip
            ariaLabel={t("kpi.group")}
            loading={status === "loading"}
            items={data ? buildOverviewKpis(data.kpis, t, tc) : placeholders}
          />
        )}
        <PlatformPanel platforms={data?.by_platform ?? []} status={status} />
      </div>
      <SpendRoasPanel daily={data?.daily ?? []} status={status} onRetry={retry} />
      <LabelChangesPanel changes={data?.recent_label_changes ?? []} status={status} onRetry={retry} />
    </div>
  );
}
