import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useOverview } from "../../../app/api";
import { formatInteger, formatUsd } from "../../../components/format";
import { Skeleton } from "../../../components/Skeleton";
import { Tooltip } from "../../../components/Tooltip";
import { SUMMARY_LIMIT, useCreativeSummary } from "../api";
import { formatDay } from "../display";

import type { FilterState } from "../../../components/filters";
import type { CreativeRow } from "../contract";
import type { ReactNode } from "react";

interface Summary {
  count: number;
  truncated: boolean;
  withAi: number;
  multiCampaign: number;
  latestDelivery: string | null;
}

export const summarize = (rows: readonly CreativeRow[], truncated: boolean): Summary => {
  let latest: string | null = null;
  for (const row of rows) {
    if (row.last_delivery_date !== null && (latest === null || row.last_delivery_date > latest)) {
      latest = row.last_delivery_date;
    }
  }
  return {
    count: rows.length,
    truncated,
    withAi: rows.filter((row) => row.attributes.some((item) => item.source === "ai")).length,
    multiCampaign: rows.filter((row) => row.campaign_count > 1).length,
    latestDelivery: latest,
  };
};

interface FigureProps {
  label: string;
  value: string;
  labelFirst?: boolean | undefined;
  children?: ReactNode | undefined;
}

function Figure({ label, value, labelFirst = false, children }: FigureProps) {
  const number = <span className="num font-semibold text-foreground">{value}</span>;
  return (
    <span className="inline-flex items-center gap-1">
      {labelFirst ? null : number}
      <span>{label}</span>
      {labelFirst ? number : null}
      {children}
    </span>
  );
}

export function useSummaryMeta(filters: FilterState): ReactNode[] {
  const { t } = useTranslation("creatives");
  const query = useCreativeSummary(filters);
  const overview = useOverview(filters);
  if (query.isError) return [t("summary.unavailable")];
  if (query.data === undefined) {
    return [<Skeleton key="summary" data-testid="summary-skeleton" className="h-3 w-72" />];
  }
  const summary = summarize(query.data.items, query.data.next_cursor !== null);
  const count = `${formatInteger(summary.count)}${summary.truncated ? "+" : ""}`;
  return [
    <Figure key="count" value={count} label={t("summary.creatives")}>
      <Tooltip content={t("summary.scope", { limit: SUMMARY_LIMIT })}>
        <span tabIndex={0} aria-label={t("summary.scopeLabel")} className="text-foreground-subtle">
          <Info aria-hidden="true" className="size-3.5" />
        </span>
      </Tooltip>
    </Figure>,
    overview.data === undefined ? null : (
      <Figure key="spend" labelFirst value={formatUsd(overview.data.kpis.spend)} label={t("summary.spend")} />
    ),
    <Figure key="ai" value={formatInteger(summary.withAi)} label={t("summary.withAi")} />,
    <Figure key="campaigns" value={formatInteger(summary.multiCampaign)} label={t("summary.multiCampaign")} />,
    summary.latestDelivery === null ? (
      t("summary.noDelivery")
    ) : (
      <Figure key="latest" labelFirst value={formatDay(summary.latestDelivery)} label={t("summary.latestDelivery")} />
    ),
  ];
}
