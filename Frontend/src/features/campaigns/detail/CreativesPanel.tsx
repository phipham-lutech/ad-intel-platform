import { useTranslation } from "react-i18next";

import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { formatInteger, formatPercent, formatUsd } from "../../../components/format";
import { LabelBadge } from "../../../components/LabelBadge";
import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";
import { MetricCell } from "../display";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type CreativeRow = Schemas["CreativeRow"];

const hasFigures = (rows: readonly CreativeRow[], pick: (row: CreativeRow) => Schemas["Metric"]): boolean =>
  rows.some((row) => pick(row).value !== null || pick(row).pending);

const METRIC_PICKS: Record<string, (row: CreativeRow) => Schemas["Metric"]> = {
  impressions: (row) => row.impressions,
  ctr: (row) => row.ctr,
  hook: (row) => row.hook_rate,
  ipm: (row) => row.ipm,
};

export function CreativesPanel({ creatives }: { creatives: readonly CreativeRow[] }) {
  const { t } = useTranslation("campaigns");

  const allColumns: DataTableColumn<CreativeRow>[] = [
    {
      id: "name",
      header: t("detail.creativeName"),
      cell: (row) => (
        <span
          title={row.display_name}
          className="block max-w-[120px] truncate @md:max-w-[160px] font-medium @2xl:max-w-[320px] @4xl:max-w-[420px]"
        >
          {row.display_name}
        </span>
      ),
    },
    { id: "spend", header: t("detail.creativeSpend"), align: "right", cell: (row) => formatUsd(row.spend) },
    {
      id: "impressions",
      header: t("detail.creativeImpressions"),
      align: "right",
      className: "hidden @3xl:table-cell",
      cell: (row) => <MetricCell metric={row.impressions} format={formatInteger} />,
    },
    {
      id: "ctr",
      header: t("detail.creativeCtr"),
      align: "right",
      className: "hidden @2xl:table-cell",
      cell: (row) => <MetricCell metric={row.ctr} format={(value) => formatPercent(value)} />,
    },
    {
      id: "hook",
      header: t("detail.creativeHook"),
      align: "right",
      className: "hidden @md:table-cell",
      cell: (row) => <MetricCell metric={row.hook_rate} format={(value) => formatPercent(value)} />,
    },
    {
      id: "ipm",
      header: t("detail.creativeIpm"),
      align: "right",
      className: "hidden @3xl:table-cell",
      cell: (row) => <MetricCell metric={row.ipm} format={(value) => Number(value).toFixed(2)} />,
    },
    {
      id: "score",
      header: t("detail.creativeScore"),
      align: "right",
      className: "hidden @xl:table-cell",
      cell: (row) => <PendingValue value={row.score === null ? null : Number(row.score).toFixed(0)} />,
    },
    {
      id: "label",
      header: t("detail.creativeLabel"),
      cell: (row) =>
        row.label === null ? (
          <PendingValue value={null} />
        ) : (
          <LabelBadge
            label={row.label}
            platformOnly={row.platform_only}
            className="flex-col items-start py-1 @md:flex-row @md:items-center @md:py-0"
          />
        ),
    },
  ];
  const columns = allColumns.filter((column) => {
    if (column.id === "score") return creatives.some((row) => row.score !== null);
    const pick = METRIC_PICKS[column.id];
    return pick === undefined || hasFigures(creatives, pick);
  });

  return (
    <Panel title={t("detail.creativesTitle")} bodyClassName="@container p-0">
      <DataTable
        caption={t("detail.creativesCaption")}
        columns={columns}
        rows={creatives}
        getRowId={(row) => row.id}
        emptyState={<EmptyState title={t("detail.creativesEmpty")} />}
      />
    </Panel>
  );
}
