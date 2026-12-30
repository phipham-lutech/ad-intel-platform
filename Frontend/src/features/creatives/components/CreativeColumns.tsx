import { useTranslation } from "react-i18next";

import { toScore } from "../../../app/adapters";
import { formatUsd } from "../../../components/format";
import { LabelBadge } from "../../../components/LabelBadge";
import { PendingValue } from "../../../components/PendingValue";
import { ScoreBar } from "../../../components/ScoreBar";
import { fmt, MetricText } from "../display";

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

interface CreativeLabelProps {
  row: Pick<CreativeRow, "label" | "platform_only">;
  stacked?: boolean | undefined;
}

export function CreativeLabel({ row, stacked = false }: CreativeLabelProps) {
  const { t } = useTranslation("creatives");
  if (row.label === null) return <PendingValue value={null} reason={t("list.noLabel")} />;
  return (
    <LabelBadge
      label={row.label}
      platformOnly={row.platform_only}
      className={stacked ? "flex-col items-start gap-y-0.5" : undefined}
    />
  );
}

export function CreativeName({ row }: { row: CreativeRow }) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
  const platforms = row.platforms.map((platform) => tc(`filters.${platform}`, { defaultValue: platform }));
  const facts = [t(`kind.${row.kind}`), ...platforms].join(" · ");
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <CreativeThumb src={row.thumbnail_url} size="row" />
      <div className="min-w-0">
        <div className="truncate font-medium" title={row.display_name}>
          {row.display_name}
        </div>
        <div className="truncate text-caption text-foreground-muted" title={facts}>
          {facts}
        </div>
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

const numeric = (column: Omit<DataTableColumn<CreativeRow>, "align">): DataTableColumn<CreativeRow> => ({
  ...column,
  align: "right",
});

// The table has to fit its frame on a desktop, so it holds the figures that rank a Creative. CPM, Campaigns, run dates
// and attributes are in the detail drawer. Hook Rate needs the room of Impr and CTR on a narrow desktop.
const WIDE_DESKTOP_ONLY = "max-2xl:hidden";

export const useCreativeColumns = (showHookRate: boolean): DataTableColumn<CreativeRow>[] => {
  const { t } = useTranslation("creatives");
  const pending = t("metric.pendingPlatform");
  const columns: DataTableColumn<CreativeRow>[] = [
    {
      id: "creative",
      header: t("columns.creative"),
      sticky: true,
      grow: true,
      growMinWidth: 200,
      sortable: true,
      cell: (row) => <CreativeName row={row} />,
    },
    { id: "label", header: t("columns.label"), cell: (row) => <CreativeLabel row={row} stacked /> },
    numeric({ id: "spend", header: t("columns.spend"), sortable: true, cell: (row) => formatUsd(row.spend) }),
    numeric({
      id: "impressions",
      header: t("columns.impressions"),
      className: WIDE_DESKTOP_ONLY,
      cell: (row) => <MetricText metric={row.impressions} format={fmt.integer} pendingReason={pending} />,
    }),
    numeric({
      id: "ctr",
      header: t("columns.ctr"),
      className: showHookRate ? WIDE_DESKTOP_ONLY : undefined,
      cell: (row) => <MetricText metric={row.ctr} format={fmt.ratio} pendingReason={pending} />,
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
  );
  return columns;
};
