import { useTranslation } from "react-i18next";

import { ChartPanel } from "../../../components/ChartPanel";
import { formatPercent } from "../../../components/format";
import { pendingRanges } from "../charts/scale";
import { SeriesChart } from "../charts/SeriesChart";

import { compactUsd, numberOf, percent, shortDate, STREAMS, usd } from "./figures";

import type { DailyReport, DailyRow, RevenueSplit } from "../api";
import type { TooltipRow } from "../charts/ChartTooltip";

const HEIGHT = 340;

export function DailyChart({ report }: { report: DailyReport }) {
  const { t } = useTranslation("campaigns");
  const { t: tx } = useTranslation("components");
  const pendingText = tx("pending.label");
  const days = report.days;
  const roasD0 = days.map((day) => numberOf(day.roas_d0.counted));
  const roasDn = days.map((day) => numberOf(day.roas_dn.counted));
  const immature = days.map((day) => (day.roas_d0.counted.pending ? null : 0));

  const streamRows = (prefix: string, split: RevenueSplit): TooltipRow[] =>
    STREAMS.map((stream) => {
      const amount = numberOf(split[stream]);
      return {
        key: `${prefix}-${stream}`,
        label: t(`drawer.kpi.${stream}`),
        color: "",
        kind: "text",
        value: amount === null ? pendingText : usd(amount),
      };
    });

  const extraRows = (index: number): TooltipRow[] => {
    const day: DailyRow | undefined = days[index];
    if (day === undefined) return [];
    const dnLabel =
      day.dn_age === null
        ? t("drawer.chart.revenueDn")
        : t("drawer.chart.revenueDnAge", { age: day.dn_age.toUpperCase() });
    return [
      { key: "d0-heading", label: t("drawer.chart.revenueD0"), color: "", kind: "heading", value: "" },
      ...streamRows("d0", day.revenue_d0),
      { key: "dn-heading", label: dnLabel, color: "", kind: "heading", value: "" },
      ...streamRows("dn", day.revenue_dn),
    ];
  };

  return (
    <ChartPanel
      title={t("drawer.chart.title")}
      headingLevel={3}
      height={HEIGHT}
      legend={[
        { label: t("drawer.kpi.roasD0"), color: "var(--chart-series-1)", shape: "line" },
        { label: t("drawer.kpi.roasDn"), color: "var(--chart-series-3)", shape: "line" },
        { label: t("drawer.kpi.spend"), color: "var(--chart-series-2)" },
        { label: t("drawer.chart.pendingShade"), color: "var(--surface-muted)", dashed: true },
      ]}
    >
      <SeriesChart
        height={HEIGHT}
        ariaLabel={t("drawer.chart.aria")}
        tableHeader={t("drawer.chart.day")}
        pendingText={pendingText}
        categories={days.map((day) => shortDate(day.date))}
        shades={pendingRanges(immature).map((range) => ({ from: range.from, to: range.to }))}
        extraTooltipRows={extraRows}
        panes={[
          {
            label: t("drawer.chart.roasPane"),
            weight: 3,
            format: (value) => formatPercent(value, 0),
            references: [{ value: 1, label: t("detail.cohortBreakEven") }],
          },
          {
            label: t("drawer.kpi.spend"),
            weight: 2,
            format: compactUsd,
            blocks: (size) => t("drawer.chart.block", { size }),
          },
        ]}
        series={[
          {
            key: "roas-dn",
            label: t("drawer.kpi.roasDn"),
            type: "line",
            color: "var(--chart-series-3)",
            values: roasDn,
            format: percent,
            annotate: true,
          },
          {
            key: "roas-d0",
            label: t("drawer.kpi.roasD0"),
            type: "line",
            color: "var(--chart-series-1)",
            values: roasD0,
            format: percent,
          },
          {
            key: "spend",
            label: t("drawer.kpi.spend"),
            type: "bar",
            color: "var(--chart-series-2)",
            pane: 1,
            values: days.map((day) => Number(day.spend)),
            format: usd,
          },
        ]}
      />
    </ChartPanel>
  );
}
