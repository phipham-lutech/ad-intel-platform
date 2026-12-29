import { useTranslation } from "react-i18next";

import { metricValue } from "../../../app/adapters";
import { ChartPanel } from "../../../components/ChartPanel";
import { EmptyState } from "../../../components/EmptyState";
import { formatPercent, formatUsd } from "../../../components/format";
import { SeriesChart } from "../../campaigns/charts/SeriesChart";
import { formatShortDay } from "../display";

import type { Schemas } from "../../../api/client";
import type { ChartPane, ChartSeries } from "../../campaigns/charts/SeriesChart";
import type { DailyReport } from "../contract";

const HEIGHT = 240;
const HEIGHT_WITH_HOOK = 360;

const toNumber = (metric: Schemas["Metric"]): number | null => {
  const value = metricValue(metric);
  return value === null ? null : Number(value);
};

const compactUsd = (value: number): string =>
  Math.abs(value) >= 1000 ? `$${String(Math.round(value / 100) / 10)}k` : formatUsd(value);

interface DailyChartProps {
  report: DailyReport | undefined;
  crossPlatform: boolean;
  status: "loading" | "error" | "ready";
  onRetry: () => void;
  className?: string | undefined;
}

export function DailyChart({ report, crossPlatform, status, onRetry, className }: DailyChartProps) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
  const days = report?.days ?? [];
  const hookValues = days.map((day) => toNumber(day.hook_rate));
  const showHook = !crossPlatform && hookValues.some((value) => value !== null);
  const offset = showHook ? 1 : 0;
  const rateSeries: ChartSeries[] = [
    {
      key: "ctr",
      label: t("columns.ctr"),
      type: "line",
      color: "var(--chart-series-3)",
      pane: offset,
      values: days.map((day) => toNumber(day.ctr)),
      format: (value) => formatPercent(value, 2),
      annotate: !showHook,
    },
  ];
  const panes: ChartPane[] = [
    { label: t("columns.ctr"), weight: 2, format: (value) => formatPercent(value, 1) },
    { label: t("columns.spend"), weight: 2, format: compactUsd, blocks: (size) => t("detail.dailyBlock", { size }) },
  ];
  if (showHook) {
    rateSeries.unshift({
      key: "hookRate",
      label: t("columns.hookRate"),
      type: "line",
      color: "var(--chart-series-1)",
      values: hookValues,
      format: (value) => formatPercent(value, 1),
      annotate: true,
    });
    panes.unshift({ label: t("columns.hookRate"), weight: 2, format: (value) => formatPercent(value, 0) });
  }
  const height = showHook ? HEIGHT_WITH_HOOK : HEIGHT;
  const legend = [
    ...rateSeries.map((item) => ({ label: item.label, color: item.color, shape: "line" as const })),
    { label: t("columns.spend"), color: "var(--chart-series-2)" },
  ];
  const empty = status === "ready" && days.length === 0;
  return (
    <ChartPanel
      title={t("detail.dailyTitle")}
      status={empty ? "ready" : status}
      onRetry={onRetry}
      height={height}
      legend={empty ? undefined : legend}
      className={className}
    >
      {empty ? (
        <EmptyState title={t("detail.noDelivery")} description={t("detail.noDeliveryHint")} />
      ) : (
        <SeriesChart
          height={height}
          ariaLabel={t("detail.dailyAria")}
          tableHeader={t("detail.day")}
          pendingText={tc("pending.label")}
          categories={days.map((day) => formatShortDay(day.date))}
          panes={panes}
          series={[
            ...rateSeries,
            {
              key: "spend",
              label: t("columns.spend"),
              type: "bar",
              color: "var(--chart-series-2)",
              pane: offset + 1,
              values: days.map((day) => Number(day.spend)),
              format: (value) => formatUsd(value),
            },
          ]}
        />
      )}
    </ChartPanel>
  );
}
