import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { MetricCell } from "../display";
import { metricState } from "../metricState";

import { integer, numberOf, percent, usd, usdCents } from "./figures";

import type { Schemas } from "../../../api/client";
import type { CountryFigures, RevenueSplit } from "../api";
import type { Stream } from "./figures";
import type { ColumnGroup, FigureColumn } from "./SortableFigureTable";

type Cohort = "d0" | "dn";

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

interface MetricOptions<T> {
  id: string;
  header: string;
  pick: (row: T) => Schemas["Metric"];
  format: (value: string) => string;
  priority?: number | undefined;
  reason?: Reason<T> | undefined;
}

export const metricColumn = <T,>({
  id,
  header,
  pick,
  format,
  priority,
  reason,
}: MetricOptions<T>): FigureColumn<T> => ({
  id,
  header,
  priority,
  sortValue: (row) => numberOf(pick(row)),
  cell: (row) => <MetricCell metric={pick(row)} format={format} reason={reasonOf(reason, row)} />,
});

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
  const revenueOf = (row: T, cohort: Cohort): RevenueSplit => (cohort === "d0" ? row.revenue_d0 : row.revenue_dn);
  const roasOf = (row: T, cohort: Cohort): RevenueSplit => (cohort === "d0" ? row.roas_d0 : row.roas_dn);
  const revenueColumn = (cohort: Cohort, priority: number): FigureColumn<T> => ({
    ...metricColumn<T>({
      id: `${cohort}-revenue`,
      header: t("drawer.table.revenue"),
      pick: (row) => revenueOf(row, cohort).counted,
      format: usd,
      priority,
      reason: cohortReason,
    }),
    split: (row, stream: Stream) => (
      <MetricCell metric={revenueOf(row, cohort)[stream]} format={usd} reason={cohortReason} />
    ),
  });
  const roasColumn = (cohort: Cohort, priority: number): FigureColumn<T> => ({
    id: `${cohort}-roas`,
    header: t("drawer.table.roas"),
    priority,
    sortValue: (row) => numberOf(roasOf(row, cohort).counted),
    cell: (row) => <RoasValue metric={roasOf(row, cohort).counted} reason={unlessSpend(cohortReason)(row)} />,
    split: (row, stream: Stream) => (
      <RoasValue metric={roasOf(row, cohort)[stream]} reason={unlessSpend(cohortReason)(row)} toned={false} />
    ),
  });

  return [
    {
      id: "delivery",
      label: t("drawer.table.groupDelivery"),
      columns: [
        metricColumn<T>({
          id: "spend",
          header: t("drawer.table.spend"),
          pick: extras.spend,
          format: usd,
          priority: 1,
          reason: spendReason,
        }),
        metricColumn<T>({
          id: "impressions",
          header: t("drawer.table.impressions"),
          pick: (row) => row.impressions,
          format: integer,
          priority: 11,
          reason: unlessSpend(),
        }),
        metricColumn<T>({
          id: "cpm",
          header: t("drawer.table.cpm"),
          pick: (row) => row.cpm,
          format: usdCents,
          priority: 10,
          reason: unlessSpend(),
        }),
        metricColumn<T>({
          id: "clicks",
          header: t("drawer.table.clicks"),
          pick: (row) => row.link_clicks,
          format: integer,
          priority: 13,
          reason: unlessSpend(),
        }),
        metricColumn<T>({
          id: "ctr",
          header: t("drawer.table.ctr"),
          pick: (row) => row.ctr,
          format: (value) => percent(value),
          priority: 7,
          reason: unlessSpend(),
        }),
      ],
    },
    {
      id: "install",
      label: t("drawer.table.groupInstall"),
      columns: [
        metricColumn<T>({
          id: "installs",
          header: t("drawer.table.installs"),
          pick: (row) => row.installs,
          format: integer,
          priority: 4,
          reason: installReason,
        }),
        metricColumn<T>({
          id: "cpi",
          header: t("drawer.table.cpi"),
          pick: (row) => row.cpi,
          format: usdCents,
          priority: 5,
          reason: unlessSpend(installReason),
        }),
        ...(extras.install ?? []),
      ],
    },
    {
      id: "d0",
      label: t("drawer.table.groupD0"),
      columns: [revenueColumn("d0", 9), roasColumn("d0", 3)],
    },
    {
      id: "dn",
      label: t("drawer.table.groupDn"),
      columns: [revenueColumn("dn", 6), roasColumn("dn", 2), ...(extras.dn ?? [])],
    },
  ];
};
