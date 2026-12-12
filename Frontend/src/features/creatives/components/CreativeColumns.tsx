import { useTranslation } from "react-i18next";

import { metricValue, toScore } from "../../../app/adapters";
import { formatUsd } from "../../../components/format";
import { LabelBadge } from "../../../components/LabelBadge";
import { PendingValue } from "../../../components/PendingValue";
import { ScoreBar } from "../../../components/ScoreBar";

import { AttributeChips } from "./AttributeChips";
import { CreativeThumb } from "./CreativeThumb";
import { PlatformTag } from "./PlatformTag";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { NumericInput } from "../../../components/format";

export type CreativeRow = Schemas["CreativeRow"];

export const SORT_BY_COLUMN: Record<string, Schemas["CreativeSort"]> = {
  creative: "name",
  spend: "spend",
  ipm: "ipm",
  hookRate: "hook_rate",
  score: "score",
};

export const formatHookRate = (percent: NumericInput): string => `${Number(percent).toFixed(1)}%`;

export function CreativeLabel({ row }: { row: CreativeRow }) {
  const { t } = useTranslation("creatives");
  if (row.label === null) return <PendingValue value={null} reason={t("list.noLabel")} />;
  return <LabelBadge label={row.label} platformOnly={row.platform_only} />;
}

export function CreativeName({ row }: { row: CreativeRow }) {
  const { t } = useTranslation("creatives");
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <CreativeThumb src={row.thumbnail_url} size="sm" />
      <div className="min-w-0">
        <div className="max-w-[220px] truncate font-medium" title={row.display_name}>
          {row.display_name}
        </div>
        <div className="text-caption text-foreground-muted">{t(`kind.${row.kind}`)}</div>
      </div>
    </div>
  );
}

export function PlatformList({ platforms }: { platforms: readonly string[] }) {
  return (
    <span className="inline-flex items-center gap-2">
      {platforms.map((platform) => (
        <PlatformTag key={platform} platform={platform} />
      ))}
    </span>
  );
}

export const useCreativeColumns = (showHookRate: boolean): DataTableColumn<CreativeRow>[] => {
  const { t } = useTranslation("creatives");
  const columns: DataTableColumn<CreativeRow>[] = [
    {
      id: "creative",
      header: t("columns.creative"),
      sticky: true,
      sortable: true,
      cell: (row) => <CreativeName row={row} />,
    },
    { id: "label", header: t("columns.label"), cell: (row) => <CreativeLabel row={row} /> },
    { id: "platform", header: t("columns.platform"), cell: (row) => <PlatformList platforms={row.platforms} /> },
    {
      id: "spend",
      header: t("columns.spend"),
      align: "right",
      sortable: true,
      cell: (row) => formatUsd(row.spend),
    },
    {
      id: "ipm",
      header: t("columns.ipm"),
      align: "right",
      sortable: true,
      cell: (row) => <PendingValue value={metricValue(row.ipm)} format={(v) => Number(v).toFixed(2)} />,
    },
  ];
  if (showHookRate) {
    columns.push({
      id: "hookRate",
      header: t("columns.hookRate"),
      align: "right",
      sortable: true,
      cell: (row) => <PendingValue value={metricValue(row.hook_rate)} format={formatHookRate} />,
    });
  }
  columns.push(
    { id: "score", header: t("columns.score"), sortable: true, cell: (row) => <ScoreBar score={toScore(row.score)} /> },
    {
      id: "attributes",
      header: t("columns.attributes"),
      cell: (row) => <AttributeChips attributes={row.attributes} max={1} />,
    },
  );
  return columns;
};
