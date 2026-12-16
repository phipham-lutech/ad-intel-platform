import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { toScore } from "../../app/adapters";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { formatPercent, formatUsd } from "../../components/format";
import { GateChecklist } from "../../components/GateChecklist";
import { LabelBadge } from "../../components/LabelBadge";
import { PendingValue } from "../../components/PendingValue";
import { ScoreBar } from "../../components/ScoreBar";

import { MetricCell, PlatformTag, toDisplayGates, useOsName } from "./display";

import type { Schemas } from "../../api/client";
import type { DataTableColumn, DataTablePagination, DataTableSort } from "../../components/DataTable";
import type { ListSort } from "./useCampaignList";
import type { MouseEvent } from "react";

type Row = Schemas["CampaignRow"];

interface CampaignTableProps {
  rows: readonly Row[];
  status: "ready" | "loading" | "error";
  sort: ListSort;
  onSortChange: (sort: ListSort) => void;
  pagination: DataTablePagination;
  onRetry: () => void;
  onOpen: (row: Row) => void;
}

const SORTABLE = new Set<string>(["name", "spend", "cpi", "roas_d7", "score"]);

const isPlainClick = (event: MouseEvent): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

const isSortKey = (value: string): value is Schemas["CampaignSort"] => SORTABLE.has(value);

export function CampaignTable({ rows, status, sort, onSortChange, pagination, onRetry, onOpen }: CampaignTableProps) {
  const { t } = useTranslation("campaigns");
  const osName = useOsName();

  const columns: DataTableColumn<Row>[] = [
    {
      id: "name",
      header: t("table.name"),
      sortable: true,
      sticky: true,
      className: "max-w-[240px] min-w-[200px]",
      cell: (row) => (
        <div className="min-w-0">
          <Link
            to="/campaigns"
            search={(previous) => ({ ...previous, campaign: row.id })}
            title={row.name}
            aria-label={t("table.open", { name: row.name })}
            onClick={(event) => {
              event.stopPropagation();
              if (isPlainClick(event)) {
                event.preventDefault();
                onOpen(row);
              }
            }}
            className="block truncate font-medium text-foreground hover:text-primary"
          >
            {row.name}
          </Link>
          <span className="block truncate text-caption text-foreground-muted">
            {row.app_name ?? t("table.emptyUnmapped")}
          </span>
        </div>
      ),
    },
    {
      id: "label",
      header: t("table.label"),
      className: "max-w-[120px]",
      cell: (row) =>
        row.label === null ? (
          <PendingValue value={null} />
        ) : (
          <LabelBadge label={row.label} platformOnly={row.platform_only} className="flex-wrap" />
        ),
    },
    {
      id: "platform",
      header: t("table.platform"),
      cell: (row) => (
        <div className="min-w-0">
          <PlatformTag platform={row.platform} />
          <span className="block text-caption text-foreground-muted">{osName(row.os)}</span>
        </div>
      ),
    },
    {
      id: "spend",
      header: t("table.spend"),
      align: "right",
      sortable: true,
      cell: (row) => formatUsd(row.spend),
    },
    {
      id: "cpi",
      header: t("table.cpi"),
      align: "right",
      sortable: true,
      cell: (row) => (
        <MetricCell metric={row.cpi} format={(value) => formatUsd(value, 2)} reason={t("table.pendingCpi")} />
      ),
    },
    {
      id: "roas_d7",
      header: t("table.roasD7"),
      align: "right",
      sortable: true,
      cell: (row) => (
        <MetricCell metric={row.roas_d7} format={(value) => formatPercent(value)} reason={t("table.pendingRoas")} />
      ),
    },
    {
      id: "score",
      header: t("table.score"),
      sortable: true,
      cell: (row) => <ScoreBar score={toScore(row.score)} />,
    },
    {
      id: "gates",
      header: t("table.gates"),
      headerTip: t("table.gatesTip"),
      cell: (row) => <GateChecklist gates={toDisplayGates(row.gates)} />,
    },
  ];

  const tableSort: DataTableSort = { columnId: sort.key, direction: sort.order };

  return (
    <DataTable
      caption={t("table.caption")}
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      rowLabel={(row) => row.name}
      status={status}
      skeletonRows={8}
      sort={tableSort}
      onSortChange={(next) => {
        if (next === null || !isSortKey(next.columnId)) return;
        onSortChange({ key: next.columnId, order: next.direction });
      }}
      onRowClick={onOpen}
      pagination={pagination}
      emptyState={<EmptyState title={t("table.emptyTitle")} description={t("table.emptyHint")} />}
      onRetry={onRetry}
    />
  );
}
