import { useTranslation } from "react-i18next";

import { toScore } from "../../../app/adapters";
import { formatUsd } from "../../../components/format";
import { LabelBadge } from "../../../components/LabelBadge";
import { PendingValue } from "../../../components/PendingValue";
import { ScoreBar } from "../../../components/ScoreBar";
import { fmt, formatShortDay, MetricText } from "../display";

import { AttributeChips } from "./AttributeChips";
import { CreativeThumb } from "./CreativeThumb";
import { PlatformTag } from "./PlatformTag";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { NumericInput } from "../../../components/format";
import type { CreativeRow } from "../contract";

export type { CreativeRow };

export const SORT_BY_COLUMN: Record<string, Schemas["CreativeSort"]> = {
  creative: "name",
  spend: "spend",
  hookRate: "hook_rate",
  score: "score",
};

export const formatHookRate = (percent: NumericInput): string => `${Number(percent).toFixed(1)}%`;

export function CreativeLabel({ row }: { row: Pick<CreativeRow, "label" | "platform_only"> }) {
  const { t } = useTranslation("creatives");
  if (row.label === null) return <PendingValue value={null} reason={t("list.noLabel")} />;
  return <LabelBadge label={row.label} platformOnly={row.platform_only} />;
}

export function CreativeName({ row }: { row: CreativeRow }) {
  const { t } = useTranslation("creatives");
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <CreativeThumb src={row.thumbnail_url} size="row" />
      <div className="min-w-0">
        <div className="truncate font-medium" title={row.display_name}>
          {row.display_name}
        </div>
        <div className="text-caption text-foreground-muted">{t(`kind.${row.kind}`)}</div>
      </div>
    </div>
  );
}

export function PlatformList({ platforms }: { platforms: readonly string[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {platforms.map((platform) => (
        <PlatformTag key={platform} platform={platform} />
      ))}
    </span>
  );
}

function DeliveryWindow({ row }: { row: CreativeRow }) {
  const { t } = useTranslation("creatives");
  if (row.first_delivery_date === null || row.last_delivery_date === null) {
    return <PendingValue value={null} reason={t("list.noDelivery")} />;
  }
  return (
    <span className="num whitespace-nowrap text-foreground-muted">
      {`${formatShortDay(row.first_delivery_date)} – ${formatShortDay(row.last_delivery_date)}`}
    </span>
  );
}

const numeric = (column: Omit<DataTableColumn<CreativeRow>, "align">): DataTableColumn<CreativeRow> => ({
  ...column,
  align: "right",
});

export const useCreativeColumns = (showHookRate: boolean): DataTableColumn<CreativeRow>[] => {
  const { t } = useTranslation("creatives");
  const pending = t("metric.pendingPlatform");
  const columns: DataTableColumn<CreativeRow>[] = [
    {
      id: "creative",
      header: t("columns.creative"),
      sticky: true,
      grow: true,
      growMinWidth: 260,
      sortable: true,
      cell: (row) => <CreativeName row={row} />,
    },
    { id: "label", header: t("columns.label"), cell: (row) => <CreativeLabel row={row} /> },
    numeric({ id: "spend", header: t("columns.spend"), sortable: true, cell: (row) => formatUsd(row.spend) }),
    numeric({
      id: "impressions",
      header: t("columns.impressions"),
      cell: (row) => <MetricText metric={row.impressions} format={fmt.integer} pendingReason={pending} />,
    }),
    numeric({
      id: "ctr",
      header: t("columns.ctr"),
      cell: (row) => <MetricText metric={row.ctr} format={fmt.ratio} pendingReason={pending} />,
    }),
    numeric({
      id: "cpm",
      header: t("columns.cpm"),
      cell: (row) => <MetricText metric={row.cpm} format={fmt.usdCents} pendingReason={pending} />,
    }),
  ];
  if (showHookRate) {
    columns.push(
      numeric({
        id: "hookRate",
        header: t("columns.hookRate"),
        sortable: true,
        cell: (row) => (
          <MetricText
            metric={row.hook_rate}
            format={formatHookRate}
            pendingReason={pending}
            notApplicableReason={t(row.kind === "video" ? "metric.hookRateNoViews" : "metric.hookRateImage")}
          />
        ),
      }),
    );
  }
  columns.push(
    numeric({
      id: "platformInstalls",
      header: t("columns.platformInstalls"),
      headerTip: t("metric.platformReportedTip"),
      cell: (row) => <MetricText metric={row.platform_installs} format={fmt.integer} pendingReason={pending} />,
    }),
    numeric({
      id: "platformCpi",
      header: t("columns.platformCpi"),
      headerTip: t("metric.platformReportedTip"),
      cell: (row) => <MetricText metric={row.platform_cpi} format={fmt.usdCents} pendingReason={pending} />,
    }),
    { id: "score", header: t("columns.score"), sortable: true, cell: (row) => <ScoreBar score={toScore(row.score)} /> },
    numeric({ id: "campaigns", header: t("columns.campaigns"), cell: (row) => fmt.integer(row.campaign_count) }),
    { id: "delivery", header: t("columns.delivery"), cell: (row) => <DeliveryWindow row={row} /> },
    { id: "platform", header: t("columns.platform"), cell: (row) => <PlatformList platforms={row.platforms} /> },
    {
      id: "attributes",
      header: t("columns.attributes"),
      cell: (row) => <AttributeChips attributes={row.attributes} max={2} />,
    },
  );
  return columns;
};
