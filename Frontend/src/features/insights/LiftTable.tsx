import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { formatPercent } from "../../components/format";

import { attributeLabel, osLabel, platformLabel } from "./labels";
import { LiftCiBar } from "./LiftCiBar";
import { ciScaleMax, formatLift } from "./model";

import type { DataTableColumn, DataTablePagination, DataTableSort } from "../../components/DataTable";
import type { LiftRow } from "./model";

interface LiftTableProps {
  rows: readonly LiftRow[];
  scaleRows: readonly LiftRow[];
  status: "ready" | "loading" | "error";
  appNames: ReadonlyMap<string, string>;
  sort: DataTableSort | null;
  onSortChange: (sort: DataTableSort | null) => void;
  pagination: DataTablePagination | undefined;
  onRetry: () => void;
}

export function LiftTable({
  rows,
  scaleRows,
  status,
  appNames,
  sort,
  onSortChange,
  pagination,
  onRetry,
}: LiftTableProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("components");
  const scaleMax = useMemo(() => ciScaleMax(scaleRows), [scaleRows]);

  const columns = useMemo<DataTableColumn<LiftRow>[]>(
    () => [
      {
        id: "attribute",
        header: t("lift.column.attribute"),
        sortable: true,
        sticky: true,
        cell: (row) => (
          <span className="flex flex-col leading-tight">
            <span className="font-medium">{row.value}</span>
            <span className="text-caption text-foreground-muted">{attributeLabel(t, row.attribute)}</span>
          </span>
        ),
      },
      {
        id: "app",
        header: t("lift.column.app"),
        cell: (row) => appNames.get(row.app_id) ?? t("lift.unknownApp"),
        className: "max-w-44 truncate",
      },
      { id: "os", header: t("lift.column.os"), cell: (row) => osLabel(tc, row.os) },
      { id: "platform", header: t("lift.column.platform"), cell: (row) => platformLabel(tc, row.platform) },
      { id: "cohort", header: t("lift.column.cohort"), cell: (row) => row.cohort_age.toUpperCase() },
      {
        id: "with_n",
        header: t("lift.column.sample"),
        sortable: true,
        align: "right",
        cell: (row) => `${String(row.with_n)} / ${String(row.without_n)}`,
      },
      {
        id: "win_rate_with",
        header: t("lift.column.winRateWith"),
        sortable: true,
        align: "right",
        cell: (row) => formatPercent(row.win_rate_with),
      },
      {
        id: "win_rate_without",
        header: t("lift.column.winRateWithout"),
        align: "right",
        cell: (row) => formatPercent(row.win_rate_without),
      },
      {
        id: "lift",
        header: t("lift.column.lift"),
        sortable: true,
        align: "right",
        cell: (row) => <span className="font-semibold">{formatLift(row.lift)}</span>,
      },
      {
        id: "ci_low",
        header: t("lift.column.ci"),
        headerTip: t("lift.ciTip"),
        sortable: true,
        cell: (row) => (
          <span className="flex items-center gap-2">
            <LiftCiBar row={row} scaleMax={scaleMax} />
            <span className="num text-foreground-muted">{`${formatLift(row.ci_low)}–${formatLift(row.ci_high)}`}</span>
          </span>
        ),
      },
    ],
    [t, tc, appNames, scaleMax],
  );

  return (
    <DataTable
      caption={t("lift.tableCaption")}
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      rowLabel={(row) => `${row.attribute} ${row.value}`}
      status={status}
      sort={sort}
      onSortChange={onSortChange}
      pagination={pagination}
      onRetry={onRetry}
      emptyState={<EmptyState title={t("lift.empty")} description={t("lift.emptyHint")} />}
    />
  );
}
