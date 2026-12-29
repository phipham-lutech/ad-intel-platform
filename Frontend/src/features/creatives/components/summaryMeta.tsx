import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useOverview } from "../../../app/api";
import { formatInteger, formatUsd } from "../../../components/format";
import { Skeleton } from "../../../components/Skeleton";
import { Tooltip } from "../../../components/Tooltip";
import { useCreativeSummary } from "../api";
import { formatDay } from "../display";

import type { FilterState } from "../../../components/filters";
import type { ReactNode } from "react";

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
  const summary = query.data;
  return [
    <Figure key="count" value={formatInteger(summary.creatives)} label={t("summary.creatives")}>
      <Tooltip content={t("summary.scope")}>
        <span tabIndex={0} aria-label={t("summary.scopeLabel")} className="text-foreground-subtle">
          <Info aria-hidden="true" className="size-3.5" />
        </span>
      </Tooltip>
    </Figure>,
    overview.data === undefined ? null : (
      <Figure key="spend" labelFirst value={formatUsd(overview.data.kpis.spend)} label={t("summary.spend")} />
    ),
    <Figure key="ai" value={formatInteger(summary.with_ai_attributes)} label={t("summary.withAi")} />,
    <Figure key="campaigns" value={formatInteger(summary.multi_campaign)} label={t("summary.multiCampaign")} />,
    summary.latest_delivery_date === null ? (
      t("summary.noDelivery")
    ) : (
      <Figure
        key="latest"
        labelFirst
        value={formatDay(summary.latest_delivery_date)}
        label={t("summary.latestDelivery")}
      />
    ),
  ];
}
