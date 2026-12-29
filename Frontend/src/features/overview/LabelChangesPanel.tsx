import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { LabelBadge } from "../../components/LabelBadge";
import { Panel } from "../../components/Panel";

import type { Schemas } from "../../api/client";
import type { DataTableColumn } from "../../components/DataTable";

interface LabelChangesPanelProps {
  changes: readonly Schemas["LabelChange"][];
  status: "ready" | "loading" | "error";
  onRetry: () => void;
}

const NEW_BADGE = cn(
  "inline-flex h-[22px] w-fit items-center rounded-badge border border-dashed border-border-strong px-2",
  "text-label text-foreground-muted",
);

const formatDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function LabelChangesPanel({ changes, status, onRetry }: LabelChangesPanelProps) {
  const { t } = useTranslation("overview");

  const columns: DataTableColumn<Schemas["LabelChange"]>[] = [
    {
      id: "name",
      header: t("changes.name"),
      grow: true,
      cell: (row) => (
        <div className="min-w-0">
          {row.level === "campaign" ? (
            <Link
              to="/campaigns/$campaignId"
              params={{ campaignId: row.subject_id }}
              title={row.name}
              className="block truncate font-medium text-foreground hover:text-primary"
            >
              {row.name}
            </Link>
          ) : (
            <span title={row.name} className="block truncate font-medium">
              {row.name}
            </span>
          )}
          <span className="num block text-caption text-foreground-muted sm:hidden">{formatDay(row.changed_on)}</span>
        </div>
      ),
    },
    {
      id: "level",
      header: t("changes.level"),
      className: "hidden sm:table-cell",
      cell: (row) => t(`changes.${row.level}`),
    },
    {
      id: "change",
      header: t("changes.change"),
      cell: (row) => (
        <span className="inline-grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1 py-2 sm:flex sm:py-0">
          {row.from_label === null ? (
            <span className={cn(NEW_BADGE, "col-span-2")}>{t("changes.new")}</span>
          ) : (
            <LabelBadge label={row.from_label} className="col-span-2 opacity-75" />
          )}
          <ArrowRight aria-hidden="true" className="size-3 text-foreground-subtle" />
          <LabelBadge label={row.to_label} />
        </span>
      ),
    },
    {
      id: "date",
      header: t("changes.date"),
      align: "right",
      className: "hidden sm:table-cell",
      cell: (row) => formatDay(row.changed_on),
    },
  ];

  return (
    <Panel
      title={t("changes.title")}
      bodyClassName="p-0"
      actions={
        <Link to="/campaigns" className="text-table font-medium text-primary hover:underline">
          {t("changes.all")}
        </Link>
      }
    >
      <DataTable
        caption={t("changes.caption")}
        columns={columns}
        rows={changes}
        getRowId={(row) => `${row.subject_id}-${row.changed_on}-${row.to_label}`}
        status={status}
        skeletonRows={3}
        onRetry={onRetry}
        emptyState={<EmptyState title={t("changes.emptyTitle")} description={t("changes.emptyHint")} />}
      />
    </Panel>
  );
}
