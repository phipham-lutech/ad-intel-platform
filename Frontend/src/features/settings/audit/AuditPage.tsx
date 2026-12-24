import { useState } from "react";
import { useTranslation } from "react-i18next";

import { DataTable } from "../../../components/DataTable";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { TextField } from "../access/fields";
import { dayEndIso, dayStartIso, formatDateTime } from "../access/format";
import { EMPTY_AUDIT_FILTERS, PAGE_SIZE, useAuditLog, usePermissionCatalog, useUserLookup } from "../access/queries";
import { useCursorPager } from "../access/usePager";

import { AuditDetail } from "./AuditDetail";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { AuditFilters } from "../access/queries";

type Entry = Schemas["AuditEntry"];

export function AuditPage() {
  const { t } = useTranslation("settingsAccess");
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const [selected, setSelected] = useState<Entry | null>(null);
  const pager = useCursorPager(JSON.stringify(filters));
  const log = useAuditLog(
    filters,
    {
      from: filters.from === "" ? undefined : dayStartIso(filters.from),
      to: filters.to === "" ? undefined : dayEndIso(filters.to),
    },
    pager.cursor,
  );
  const catalog = usePermissionCatalog();
  const users = useUserLookup();

  const features = [...new Set((catalog.data ?? []).map((entry) => entry.feature))];
  const items = log.data?.items ?? [];
  const status = log.isPending ? "loading" : log.isError ? "error" : "ready";
  const filtered = Object.values(filters).some((value) => value !== "");
  const rangeError =
    filters.from !== "" && filters.to !== "" && filters.from > filters.to ? t("audit.rangeError") : undefined;
  const patch = (next: Partial<AuditFilters>): void => {
    setFilters({ ...filters, ...next });
  };

  const columns: DataTableColumn<Entry>[] = [
    { id: "time", header: t("audit.col.time"), align: "right", cell: (entry) => formatDateTime(entry.created_at) },
    { id: "actor", header: t("audit.col.actor"), cell: (entry) => entry.actor_email ?? t("audit.system") },
    {
      id: "permission",
      header: t("audit.col.permission"),
      cell: (entry) => <span className="font-mono text-label">{entry.permission}</span>,
    },
    {
      id: "action",
      header: t("audit.col.action"),
      cell: (entry) => <span className="font-mono text-label">{entry.action}</span>,
    },
    {
      id: "target",
      header: t("audit.col.target"),
      cell: (entry) => <span className="font-mono text-label">{entry.target_id ?? t("audit.noValue")}</span>,
    },
  ];

  const rangeFrom = pager.pageIndex * PAGE_SIZE + 1;

  return (
    <Panel
      title={t("audit.caption")}
      bodyClassName="p-0"
      actions={
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            label={t("audit.feature")}
            value={filters.feature}
            options={[
              { value: "", label: t("audit.featureAll") },
              ...features.map((feature) => ({ value: feature, label: feature })),
            ]}
            onChange={(feature) => {
              patch({ feature });
            }}
            className="w-40"
          />
          <SelectField
            label={t("audit.actor")}
            value={filters.actorId}
            options={[
              { value: "", label: t("audit.actorAll") },
              ...(users.data ?? []).map((user) => ({ value: user.id, label: user.email })),
            ]}
            onChange={(actorId) => {
              patch({ actorId });
            }}
            className="w-48"
          />
          <TextField
            label={t("audit.from")}
            type="date"
            value={filters.from}
            onChange={(from) => {
              patch({ from });
            }}
            className="w-36"
          />
          <TextField
            label={t("audit.to")}
            type="date"
            value={filters.to}
            onChange={(to) => {
              patch({ to });
            }}
            error={rangeError}
            className="w-36"
          />
        </div>
      }
    >
      <DataTable
        caption={t("audit.caption")}
        columns={columns}
        rows={items}
        getRowId={(entry) => entry.id}
        rowLabel={(entry) => entry.action}
        status={status}
        onRowClick={setSelected}
        onRetry={() => {
          void log.refetch();
        }}
        emptyState={<EmptyState title={rangeError ?? (filtered ? t("audit.emptyFiltered") : t("audit.empty"))} />}
        pagination={
          items.length === 0 && !pager.hasPrevious
            ? undefined
            : {
                from: items.length === 0 ? 0 : rangeFrom,
                to: rangeFrom + items.length - 1,
                hasPrevious: pager.hasPrevious,
                hasNext: log.data?.next_cursor != null,
                onPrevious: pager.goPrevious,
                onNext: () => {
                  const next = log.data?.next_cursor;
                  if (next != null) pager.goNext(next);
                },
              }
        }
      />
      <Drawer
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={t("audit.detailTitle")}
      >
        {selected === null ? null : <AuditDetail entry={selected} />}
      </Drawer>
    </Panel>
  );
}
