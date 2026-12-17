import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { MetricCell } from "../display";
import { metricState } from "../metricState";

import { integer, percent, usd, usdCents } from "./figures";

import type { Schemas } from "../../../api/client";
import type { CountryFigures } from "../api";
import type { ColumnGroup, FigureColumn } from "./GroupedTable";

interface RoasValueProps {
  metric: Schemas["Metric"];
  reason?: string | undefined;
  toned?: boolean | undefined;
}

export function RoasValue({ metric, reason, toned = true }: RoasValueProps) {
  const state = metricState(metric);
  const tone = toned && state.kind === "value" && (Number(state.value) >= 1 ? "text-success" : "text-destructive");
  return (
    <span className={cn(tone)}>
      <MetricCell metric={metric} format={percent} reason={reason} />
    </span>
  );
}

// Spend is a Metric so a country can wait for its own pull; a day always knows it.
export type SharedFigures = Omit<CountryFigures, "spend">;

type Reason<T> = string | ((row: T) => string | undefined);

const reasonOf = <T,>(reason: Reason<T> | undefined, row: T): string | undefined =>
  typeof reason === "function" ? reason(row) : reason;

interface Extras<T> {
  spend: (row: T) => Schemas["Metric"];
  install?: readonly FigureColumn<T>[] | undefined;
  dn?: readonly FigureColumn<T>[] | undefined;
}

export const useFigureGroups = <T extends SharedFigures>(extras: Extras<T>): ColumnGroup<T>[] => {
  const { t } = useTranslation("campaigns");
  const spendReason = t("drawer.country.pendingSpend");
  // A figure divided by a Spend that is not in yet waits for the Spend, whatever else it waits for.
  const unlessSpend =
    (reason?: string) =>
    (row: T): string | undefined =>
      extras.spend(row).pending ? spendReason : reason;
  const cohortReason = t("drawer.kpi.pendingRevenue");
  const installReason = t("drawer.delivery.pendingInstalls");
  const metricColumn = (
    id: string,
    header: string,
    pick: (row: T) => Schemas["Metric"],
    format: (value: string) => string,
    reason?: Reason<T>,
  ): FigureColumn<T> => ({
    id,
    header,
    cell: (row) => <MetricCell metric={pick(row)} format={format} reason={reasonOf(reason, row)} />,
  });

  return [
    {
      id: "delivery",
      label: t("drawer.table.groupDelivery"),
      columns: [
        metricColumn("spend", t("drawer.table.spend"), extras.spend, usd, spendReason),
        metricColumn("impressions", t("drawer.table.impressions"), (row) => row.impressions, integer, unlessSpend()),
        metricColumn("cpm", t("drawer.table.cpm"), (row) => row.cpm, usdCents, unlessSpend()),
        metricColumn("clicks", t("drawer.table.clicks"), (row) => row.link_clicks, integer, unlessSpend()),
        metricColumn(
          "ctr",
          t("drawer.table.ctr"),
          (row) => row.ctr,
          (value) => percent(value),
          unlessSpend(),
        ),
      ],
    },
    {
      id: "install",
      label: t("drawer.table.groupInstall"),
      columns: [
        metricColumn("installs", t("drawer.table.installs"), (row) => row.installs, integer, installReason),
        metricColumn("cpi", t("drawer.table.cpi"), (row) => row.cpi, usdCents, unlessSpend(installReason)),
        ...(extras.install ?? []),
      ],
    },
    {
      id: "d0",
      label: t("drawer.table.groupD0"),
      columns: [
        metricColumn("d0-ad", t("drawer.table.ads"), (row) => row.revenue_d0.ad, usd, cohortReason),
        metricColumn("d0-iap", t("drawer.table.iap"), (row) => row.revenue_d0.iap, usd, cohortReason),
        metricColumn("d0-sub", t("drawer.table.sub"), (row) => row.revenue_d0.sub, usd, cohortReason),
        {
          id: "d0-roas",
          header: t("drawer.table.roas"),
          cell: (row) => <RoasValue metric={row.roas_d0.counted} reason={unlessSpend(cohortReason)(row)} />,
        },
      ],
    },
    {
      id: "dn",
      label: t("drawer.table.groupDn"),
      columns: [
        metricColumn("dn-revenue", t("drawer.table.revenue"), (row) => row.revenue_dn.counted, usd, cohortReason),
        {
          id: "dn-roas",
          header: t("drawer.table.roas"),
          cell: (row) => <RoasValue metric={row.roas_dn.counted} reason={unlessSpend(cohortReason)(row)} />,
        },
        ...(extras.dn ?? []),
      ],
    },
  ];
};
