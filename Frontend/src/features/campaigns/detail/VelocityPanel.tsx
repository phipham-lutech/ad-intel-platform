import { useTranslation } from "react-i18next";

import { ChartPanel } from "../../../components/ChartPanel";
import { SeriesChart } from "../charts/SeriesChart";

import type { Schemas } from "../../../api/client";

const toNumber = (value: string | null): number | null => (value === null ? null : Number(value));

const points = (value: number): string => {
  const scaled = Number((value * 100).toFixed(1));
  if (scaled === 0) return "0 pt";
  return `${scaled > 0 ? "+" : ""}${String(scaled)} pt`;
};

const shortDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function VelocityPanel({ velocity }: { velocity: readonly Schemas["VelocityPoint"][] }) {
  const { t } = useTranslation("campaigns");
  const { t: tc } = useTranslation("components");
  const roas = velocity.filter((point) => point.metric === "roas_d7");
  const hasData = roas.some((point) => point.velocity !== null);
  return (
    <ChartPanel
      title={t("detail.velocityTitle")}
      status={hasData ? "ready" : "empty"}
      height={200}
      legend={[
        { label: t("detail.velocity"), color: "var(--chart-series-2)", negativeColor: "var(--chart-negative)" },
        { label: t("detail.acceleration"), color: "var(--chart-series-3)", shape: "line" },
      ]}
    >
      <SeriesChart
        height={200}
        ariaLabel={t("detail.velocityAria")}
        tableHeader={t("detail.day")}
        pendingText={tc("pending.label")}
        categories={roas.map((point) => shortDate(point.date))}
        panes={[{ format: points }]}
        series={[
          {
            key: "velocity",
            label: t("detail.velocity"),
            type: "bar",
            color: "var(--chart-series-2)",
            negativeColor: "var(--chart-negative)",
            values: roas.map((point) => toNumber(point.velocity)),
            format: points,
          },
          {
            key: "acceleration",
            label: t("detail.acceleration"),
            type: "line",
            color: "var(--chart-series-3)",
            values: roas.map((point) => toNumber(point.acceleration)),
            format: points,
          },
        ]}
      />
    </ChartPanel>
  );
}
