import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { formatMetric } from "../campaigns/metricState";

import type { Schemas } from "../../api/client";
import type { KpiItem } from "../../components/KpiStrip";
import type { TFunction } from "i18next";

export const KPI_KEYS = ["spend", "installs", "cpi", "roasD7", "winners", "dataTrust"] as const;

type Translate = TFunction<"overview">;
type TranslateCommon = TFunction<"common">;

export const buildOverviewKpis = (kpis: Schemas["OverviewKpis"], t: Translate, tc: TranslateCommon): KpiItem[] => {
  const installs = formatMetric(kpis.installs, (value) => formatInteger(value));
  const cpi = formatMetric(kpis.cpi, (value) => formatUsd(value, 2));
  const roas = formatMetric(kpis.roas_d7, (value) => formatPercent(value));
  return [
    { key: "spend", label: tc("metric.spend"), value: formatUsd(kpis.spend), tip: t("kpi.spendTip") },
    {
      key: "installs",
      label: tc("metric.installs"),
      value: installs,
      tip: t("kpi.installsTip"),
      pendingReason: t("kpi.installsPending"),
    },
    {
      key: "cpi",
      label: tc("metric.cpi"),
      value: cpi,
      tip: t("kpi.cpiTip"),
      pendingReason: t("kpi.cpiPending"),
    },
    {
      key: "roasD7",
      label: tc("metric.roasD7"),
      value: roas,
      tip: t("kpi.roasD7Tip"),
      pendingReason: t("kpi.roasPending"),
    },
    { key: "winners", label: tc("metric.winners"), value: formatInteger(kpis.winners), tip: t("kpi.winnersTip") },
    {
      key: "dataTrust",
      label: tc("metric.dataTrust"),
      value: kpis.data_trust === null ? null : String(Math.round(Number(kpis.data_trust))),
      tip: t("kpi.dataTrustTip"),
    },
  ];
};
