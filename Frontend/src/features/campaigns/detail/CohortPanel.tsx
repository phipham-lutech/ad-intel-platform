import { useTranslation } from "react-i18next";

import { metricValue } from "../../../app/adapters";
import { ChartPanel } from "../../../components/ChartPanel";
import { formatPercent } from "../../../components/format";
import { SeriesChart } from "../charts/SeriesChart";

import type { Schemas } from "../../../api/client";

const roasOf = (point: Schemas["CohortPoint"]): number | null => {
  const value = metricValue(point.roas);
  return value === null ? null : Number(value);
};

export function CohortPanel({ curve }: { curve: readonly Schemas["CohortPoint"][] }) {
  const { t } = useTranslation("campaigns");
  const { t: tc } = useTranslation("components");
  const values = curve.map(roasOf);
  const hasData = values.some((value) => value !== null);
  return (
    <ChartPanel
      title={t("detail.cohortTitle")}
      status={hasData ? "ready" : "empty"}
      height={240}
      legend={[
        { label: t("detail.cohortRoas"), color: "var(--primary)" },
        { label: t("detail.cohortBreakEven"), color: "var(--success)", dashed: true },
      ]}
    >
      <SeriesChart
        height={240}
        ariaLabel={t("detail.cohortAria")}
        tableHeader={t("detail.cohortAge")}
        pendingText={tc("pending.label")}
        categories={curve.map((point) => point.age.toUpperCase())}
        axisFormat={{ left: (value) => formatPercent(value, 0) }}
        references={[{ value: 1, label: t("detail.cohortBreakEven"), color: "var(--success)" }]}
        series={[
          {
            key: "roas",
            label: t("detail.cohortRoas"),
            type: "line",
            color: "var(--primary)",
            values,
            format: (value) => formatPercent(value),
          },
        ]}
      />
    </ChartPanel>
  );
}
