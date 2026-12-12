import { useTranslation } from "react-i18next";

import { metricValue } from "../../app/adapters";
import { ChartPanel } from "../../components/ChartPanel";
import { formatPercent, formatUsd } from "../../components/format";
import { pendingRanges } from "../campaigns/charts/scale";
import { SeriesChart } from "../campaigns/charts/SeriesChart";

import type { Schemas } from "../../api/client";
import type { PanelStatus } from "../../components/ChartPanel";

interface SpendRoasPanelProps {
  daily: readonly Schemas["OverviewDailyPoint"][];
  status: PanelStatus;
  onRetry: () => void;
}

const shortDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

const compactUsd = (value: number): string =>
  Math.abs(value) >= 1000 ? `$${String(Math.round(value / 100) / 10)}k` : formatUsd(value);

export function SpendRoasPanel({ daily, status, onRetry }: SpendRoasPanelProps) {
  const { t } = useTranslation("overview");
  const { t: tc } = useTranslation("common");
  const spend = daily.map((point) => Number(point.spend));
  const roas = daily.map((point) => {
    const value = metricValue(point.roas_d7);
    return value === null ? null : Number(value);
  });
  const immature = daily.map((point) => (point.roas_d7.pending ? null : 0));
  return (
    <ChartPanel
      title={t("chart.title")}
      status={status === "ready" && daily.length === 0 ? "empty" : status}
      onRetry={onRetry}
      height={300}
      legend={[
        { label: tc("metric.spend"), color: "var(--primary)" },
        { label: tc("metric.roasD7"), color: "var(--accent)" },
        { label: t("chart.immature"), color: "var(--surface-muted)", dashed: true },
      ]}
    >
      <SeriesChart
        height={300}
        ariaLabel={t("chart.aria")}
        tableHeader={t("chart.day")}
        pendingText={t("chart.pending")}
        categories={daily.map((point) => shortDate(point.date))}
        shades={pendingRanges(immature).map((range) => ({ from: range.from, to: range.to }))}
        axisFormat={{ left: compactUsd, right: (value) => formatPercent(value, 0) }}
        series={[
          {
            key: "spend",
            label: tc("metric.spend"),
            type: "bar",
            color: "var(--primary)",
            values: spend,
            format: (value) => formatUsd(value),
          },
          {
            key: "roas",
            label: tc("metric.roasD7"),
            type: "line",
            color: "var(--accent)",
            axis: "right",
            values: roas,
            format: (value) => formatPercent(value),
          },
        ]}
      />
    </ChartPanel>
  );
}
