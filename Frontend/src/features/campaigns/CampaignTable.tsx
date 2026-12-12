import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { toGateResults, toScore } from "../../app/adapters";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { formatPercent, formatUsd } from "../../components/format";
import { GateChecklist } from "../../components/GateChecklist";
import { LabelBadge } from "../../components/LabelBadge";
import { PendingValue } from "../../components/PendingValue";
import { ScoreBar } from "../../components/ScoreBar";

import { MetricCell, PlatformTag, useOsName } from "./display";

import type { Schemas } from "../../api/client";
import type { DataTableColumn, DataTablePagination, DataTableSort } from "../../components/DataTable";
import type { ListSort } from "./useCampaignList";

type Row = Schemas["CampaignRow"];

interface CampaignTableProps {
  rows: readonly Row[];
  status: "ready" | "loading" | "error";
  sort: ListSort;
  onSortChange: (sort: ListSort) => void;
  pagination: DataTablePagination;
  onRetry: () => void;
}

const SORTABLE = new Set<string>(["name", "spend", "cpi", "roas_d7", "score"]);

const isSortKey = (value: string): value is Schemas["CampaignSort"] => SORTABLE.has(value);

export function CampaignTable({ rows, status, sort, onSortChange, pagination, onRetry }: CampaignTableProps) {
  const { t } = useTranslation("campaigns");
  const navigate = useNavigate();
  const osName = useOsName();

  const columns: DataTableColumn<Row>[] = [
    {
      id: "name",
      header: t("table.name"),
      sortable: true,
      sticky: true,
      className: "max-w-[300px] min-w-[220px]",
      cell: (row) => (
        <div className="min-w-0">
          <Link
            to="/campaigns/$campaignId"
            params={{ campaignId: row.id }}
            title={row.name}
            aria-label={t("table.open", { name: row.name })}
            onClick={(event) => {
              event.stopPropagation();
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
      cell: (row) =>
        row.label === null ? (
          <PendingValue value={null} />
        ) : (
          <LabelBadge label={row.label} platformOnly={row.platform_only} />
        ),
    },
    { id: "platform", header: t("table.platform"), cell: (row) => <PlatformTag platform={row.platform} /> },
    { id: "os", header: t("table.os"), cell: (row) => osName(row.os) },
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
      cell: (row) => <GateChecklist gates={toGateResults(row.gates)} />,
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
      onRowClick={(row) => {
        void navigate({ to: "/campaigns/$campaignId", params: { campaignId: row.id } });
      }}
      pagination={pagination}
      emptyState={<EmptyState title={t("table.emptyTitle")} description={t("table.emptyHint")} />}
      onRetry={onRetry}
    />
  );
}
