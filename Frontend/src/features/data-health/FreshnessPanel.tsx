import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AccordionPanel } from "../../components/AccordionPanel";
import { cn } from "../../components/cn";
import { CountBadge } from "../../components/CountBadge";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";

import {
  formatDateTime,
  formatLag,
  formatSlotDate,
  needsAttention,
  sortFreshnessRows,
  summarizeFreshness,
} from "./model";

import type { AccordionState } from "../../components/AccordionPanel";
import type { DataTableColumn, DataTableSort } from "../../components/DataTable";
import type { FreshnessRow, FreshnessSort, FreshnessSortColumn, FreshnessState } from "./model";

const STATE_DOT: Record<FreshnessState, string> = {
  fresh: "bg-success",
  late: "bg-warning",
  stale: "bg-destructive",
  none: "bg-neutral-badge border border-border-strong",
  blocked: "bg-destructive",
  inactive: "bg-foreground-subtle",
};

const PAGE_SIZE = 15;

const SORT_COLUMNS: readonly FreshnessSortColumn[] = ["name", "latest", "synced", "lag", "gaps", "state"];

const toFreshnessSort = (sort: DataTableSort | null): FreshnessSort | null => {
  const columnId = SORT_COLUMNS.find((candidate) => candidate === sort?.columnId);
  return sort && columnId ? { columnId, direction: sort.direction } : null;
};

interface FreshnessPanelProps extends AccordionState {
  rows: readonly FreshnessRow[] | null;
  status: "ready" | "loading" | "error";
  onRetry: () => void;
}

function Summary({ rows }: { rows: readonly FreshnessRow[] }) {
  const { t } = useTranslation("data-health");
  const summary = summarizeFreshness(rows);
  const items = [
    {
      label: t("freshness.summary.latestSync"),
      value: summary.latestSyncMs === null ? "—" : formatDateTime(summary.latestSyncMs),
    },
    {
      label: t("freshness.summary.onTime"),
      value: t("freshness.summary.onTimeValue", { count: summary.onTime, total: summary.total }),
    },
    ...(summary.inactive === 0
      ? []
      : [
          {
            label: t("freshness.summary.inactive"),
            value: t("freshness.summary.inactiveValue", { count: summary.inactive }),
          },
        ]),
  ];
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-table">
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 items-baseline gap-2">
          <dt className="text-foreground-muted">{item.label}</dt>
          <dd className="truncate font-semibold tabular-nums" title={item.value}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function FreshnessPanel({ rows, status, onRetry, open, onOpenChange }: FreshnessPanelProps) {
  const { t } = useTranslation("data-health");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const units = { hour: t("freshness.unit.hour"), minute: t("freshness.unit.minute") };

  const sorted = useMemo(() => {
    const listed = (rows ?? []).filter(needsAttention);
    const active = toFreshnessSort(sort);
    return active ? sortFreshnessRows(listed, active) : listed;
  }, [rows, sort]);

  const columns: DataTableColumn<FreshnessRow>[] = [
    {
      id: "name",
      header: t("freshness.columns.account"),
      sortable: true,
      sticky: true,
      grow: true,
      cell: (row) => (
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-caption text-foreground-muted uppercase">{row.platform}</span>
          <span className="truncate" title={row.name}>
            {row.name}
          </span>
        </span>
      ),
    },
    {
      id: "latest",
      header: t("freshness.columns.latest"),
      sortable: true,
      align: "right",
      cell: (row) =>
        row.latestDate === null || row.latestHour === null ? (
          "—"
        ) : (
          <span className="num whitespace-nowrap">
            {formatSlotDate(row.latestDate)} {String(row.latestHour).padStart(2, "0")}:00
          </span>
        ),
    },
    {
      id: "synced",
      header: t("freshness.columns.synced"),
      sortable: true,
      align: "right",
      className: "max-sm:table-cell sm:max-lg:hidden",
      cell: (row) => (
        <span className="num whitespace-nowrap">{row.syncedAt === null ? "—" : formatDateTime(row.syncedAt)}</span>
      ),
    },
    {
      id: "lag",
      header: t("freshness.columns.lag"),
      sortable: true,
      align: "right",
      cell: (row) => (
        <span className="num whitespace-nowrap">{row.dataLagMs === null ? "—" : formatLag(row.dataLagMs, units)}</span>
      ),
    },
    {
      id: "gaps",
      header: t("freshness.columns.gaps"),
      sortable: true,
      align: "right",
      cell: (row) => (
        <span className="num whitespace-nowrap">
          {row.gapHours === 0 ? "—" : t("freshness.gapHours", { count: row.gapHours })}
        </span>
      ),
    },
    {
      id: "state",
      header: t("freshness.columns.state"),
      sortable: true,
      cell: (row) => (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap max-sm:max-w-40 max-sm:whitespace-normal">
          <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-badge", STATE_DOT[row.state])} />
          {row.blockedBy === null ? t(`freshness.state.${row.state}`) : t(`freshness.blocked.${row.blockedBy}`)}
        </span>
      ),
    },
  ];

  const panel = {
    title: t("freshness.title"),
    badge:
      status === "ready" && sorted.length > 0 ? (
        <CountBadge tone="warning">{t("section.accounts", { count: sorted.length })}</CountBadge>
      ) : null,
    open,
    onOpenChange,
  };

  if (status === "error") {
    return (
      <AccordionPanel {...panel}>
        <ErrorState title={t("errorTitle")} onRetry={onRetry} />
      </AccordionPanel>
    );
  }

  if (rows !== null && rows.length === 0) {
    return (
      <AccordionPanel {...panel}>
        <EmptyState title={t("freshness.emptyTitle")} description={t("freshness.emptyDescription")} />
      </AccordionPanel>
    );
  }

  return (
    <AccordionPanel {...panel} bodyClassName="flex flex-col gap-4">
      {rows === null ? (
        <p role="status" className="text-table text-foreground-muted">
          {t("freshness.loading")}
        </p>
      ) : (
        <Summary rows={rows} />
      )}
      <DataTable
        caption={t("freshness.caption")}
        columns={columns}
        rows={sorted}
        pageSize={PAGE_SIZE}
        emptyState={<EmptyState title={t("freshness.clearTitle")} description={t("freshness.clearDescription")} />}
        getRowId={(row) => row.id}
        status={status === "loading" || rows === null ? "loading" : "ready"}
        skeletonRows={4}
        sort={sort}
        onSortChange={setSort}
      />
      {sorted.some((row) => row.state === "inactive") ? (
        <p className="text-caption text-foreground-muted">{t("freshness.inactiveNote")}</p>
      ) : null}
    </AccordionPanel>
  );
}
