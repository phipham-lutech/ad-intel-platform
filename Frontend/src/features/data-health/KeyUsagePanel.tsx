import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AccordionPanel } from "../../components/AccordionPanel";
import { CountBadge } from "../../components/CountBadge";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { formatInteger } from "../../components/format";
import { PendingValue } from "../../components/PendingValue";

import { isKeySortColumn, partialWeekFrom, sortKeys, useKeyUsage } from "./key-usage";
import { KeyStatus } from "./KeyStatus";
import { KeyUsageDrawer } from "./KeyUsageDrawer";
import { formatSlotDate } from "./model";

import type { AccordionState } from "../../components/AccordionPanel";
import type { DataTableColumn, DataTableSort } from "../../components/DataTable";
import type { KeyUsage } from "./key-usage";

const PAGE_SIZE = 15;

interface KeyUsagePanelProps extends AccordionState {
  platform: string;
}

export function KeyUsagePanel({ platform, open, onOpenChange }: KeyUsagePanelProps) {
  const { t } = useTranslation("data-health");
  const query = useKeyUsage();
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const now = query.dataUpdatedAt;
  const items = query.data?.items;

  const rows = useMemo(() => {
    const shown = (items ?? []).filter((item) => platform === "all" || item.provider === platform);
    return sort !== null && isKeySortColumn(sort.columnId) ? sortKeys(shown, sort.columnId, sort.direction) : shown;
  }, [items, platform, sort]);
  const selected = items?.find((item) => item.id === selectedId) ?? null;

  const nameOf = (item: KeyUsage): string =>
    item.label ?? t(`providers.${item.provider}`, { ns: "settingsConnections" });
  const count = (value: number | null) => (
    <PendingValue value={value} format={formatInteger} reason={t("keys.notCounted")} className="num" />
  );

  const columns: DataTableColumn<KeyUsage>[] = [
    {
      id: "name",
      header: t("keys.columns.name"),
      sortable: true,
      sticky: true,
      grow: true,
      cell: (item) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-semibold" title={nameOf(item)}>
            {nameOf(item)}
          </span>
          <span className="truncate text-caption text-foreground-muted">
            {t(`providers.${item.provider}`, { ns: "settingsConnections" })} · {t(`keys.type.${item.type}`)}
          </span>
        </span>
      ),
    },
    {
      id: "status",
      header: t("keys.columns.status"),
      sortable: true,
      cell: (item) => <KeyStatus item={item} now={now} compact />,
    },
    {
      id: "today",
      header: t("keys.columns.today"),
      sortable: true,
      align: "right",
      cell: (item) => count(item.requests_today),
    },
    {
      id: "yesterday",
      header: t("keys.columns.yesterday"),
      sortable: true,
      align: "right",
      cell: (item) => count(item.requests_yesterday),
    },
    {
      id: "week",
      header: t("keys.columns.week"),
      sortable: true,
      align: "right",
      cell: (item) => {
        const from = partialWeekFrom(item.counted_from, now);
        return (
          <span className="inline-flex flex-col items-end">
            {count(item.requests_last_7_days)}
            {from === null ? null : (
              <span className="text-caption whitespace-nowrap text-foreground-muted">
                {t("keys.since", { date: formatSlotDate(from) })}
              </span>
            )}
          </span>
        );
      },
    },
  ];

  const failing = rows.filter((item) => item.status === "error").length;
  const panel = {
    title: t("keys.title"),
    badge:
      items === undefined ? null : (
        <>
          <CountBadge>{t("section.keys", { count: rows.length })}</CountBadge>
          {failing === 0 ? null : (
            <CountBadge tone="warning">{t("section.keysFailing", { count: failing })}</CountBadge>
          )}
        </>
      ),
    open,
    onOpenChange,
  };

  if (query.isError && items === undefined) {
    return (
      <AccordionPanel {...panel}>
        <ErrorState title={t("errorTitle")} onRetry={() => void query.refetch()} />
      </AccordionPanel>
    );
  }

  return (
    <AccordionPanel {...panel} bodyClassName="flex flex-col gap-3">
      <p className="text-label font-normal text-foreground-muted">{t("keys.note")}</p>
      <DataTable
        caption={t("keys.caption")}
        columns={columns}
        rows={rows}
        pageSize={PAGE_SIZE}
        getRowId={(item) => item.id}
        rowLabel={(item) => t("keys.open", { name: nameOf(item) })}
        status={items === undefined ? "loading" : "ready"}
        skeletonRows={4}
        sort={sort}
        onSortChange={setSort}
        onRowClick={(item) => {
          setSelectedId(item.id);
          setDrawerOpen(true);
        }}
        emptyState={
          <EmptyState
            title={t(platform === "all" ? "keys.emptyTitle" : "keys.emptyPlatform")}
            description={t("keys.emptyDescription")}
          />
        }
      />
      {selected === null ? null : (
        <KeyUsageDrawer
          item={selected}
          name={nameOf(selected)}
          now={now}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
        />
      )}
    </AccordionPanel>
  );
}
