import { useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { DataTable } from "../../../components/DataTable";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { SelectField } from "../../../components/SelectField";
import { TextField } from "../access/fields";
import { dayEndIso, dayStartIso, formatDateTime } from "../access/format";
import { EMPTY_AUDIT_FILTERS, PAGE_SIZE, useAuditLog, usePermissionCatalog, useUserLookup } from "../access/queries";
import { useCursorPager } from "../access/usePager";
import { SettingsPane } from "../connections/form-kit";

import { AuditDetail } from "./AuditDetail";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { AuditFilters } from "../access/queries";
import type { ReactNode } from "react";

type Entry = Schemas["AuditEntry"];

// The date fields carry their label above the box, so the selects beside them do too.
function Filter({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span aria-hidden="true" className="text-label text-foreground-muted">
        {label}
      </span>
      {children}
    </div>
  );
}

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
    { id: "time", header: t("audit.col.time"), cell: (entry) => formatDateTime(entry.created_at) },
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
      grow: true,
      cell: (entry) => (
        <span className="block truncate font-mono text-label" title={entry.target_id ?? undefined}>
          {entry.target_id ?? t("audit.noValue")}
        </span>
      ),
    },
  ];

  const rangeFrom = pager.pageIndex * PAGE_SIZE + 1;

  return (
    <SettingsPane section="audit">
      <div className="grid grid-cols-2 items-start gap-3 sm:flex sm:flex-wrap">
        <Filter label={t("audit.feature")} className="sm:w-44">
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
          />
        </Filter>
        <Filter label={t("audit.actor")} className="sm:w-48">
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
          />
        </Filter>
        <TextField
          label={t("audit.from")}
          type="date"
          value={filters.from}
          onChange={(from) => {
            patch({ from });
          }}
          className="sm:w-40"
        />
        <TextField
          label={t("audit.to")}
          type="date"
          value={filters.to}
          onChange={(to) => {
            patch({ to });
          }}
          error={rangeError}
          className="sm:w-40"
        />
      </div>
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
    </SettingsPane>
  );
}
