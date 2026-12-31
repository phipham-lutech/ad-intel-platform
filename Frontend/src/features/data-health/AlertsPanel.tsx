import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AccordionPanel } from "../../components/AccordionPanel";
import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { CountBadge } from "../../components/CountBadge";
import { DataTable } from "../../components/DataTable";
import { ConfirmDialog } from "../../components/Dialog";
import { EmptyState } from "../../components/EmptyState";
import { formatInteger } from "../../components/format";
import { TabPanel, Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";
import { credentialReason } from "../settings/connections/credentialReason";

import { useReleaseHold } from "./api";
import { anomalyBlockingEnabled } from "./flags";
import { KindActionLink } from "./KindActionLink";
import { CRITICAL_KINDS, formatDateTime, KIND_ACTIONS, KIND_ORDER, sortAlertRows, toRatio } from "./model";

import type { AccordionState } from "../../components/AccordionPanel";
import type { DataTableColumn, DataTableSort } from "../../components/DataTable";
import type { ApiError } from "./api";
import type { AlertKind, AlertRow, AlertSort } from "./model";

const PAGE_SIZE = 15;
const ALL = "all";
const SORT_COLUMNS: readonly AlertSort["columnId"][] = ["kind", "subject", "time"];

interface AlertsPanelProps extends AccordionState {
  id: string;
  rows: readonly AlertRow[];
  counts: Record<AlertKind, number>;
  truncated: boolean;
  status: "ready" | "loading" | "error";
  errorCode?: string | undefined;
  onRetry: () => void;
  activeKind: AlertKind | null;
  onSelectKind: (kind: AlertKind | null) => void;
}

const toAlertSort = (sort: DataTableSort | null): AlertSort | null => {
  const columnId = SORT_COLUMNS.find((candidate) => candidate === sort?.columnId);
  return sort && columnId ? { columnId, direction: sort.direction } : null;
};

function KindBadge({ kind }: { kind: AlertKind }) {
  const { t } = useTranslation("data-health");
  const critical = CRITICAL_KINDS.has(kind);
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center rounded-badge px-2 text-label whitespace-nowrap",
        critical ? "bg-destructive-soft text-destructive" : "bg-warning-soft text-warning",
      )}
    >
      {t(`kind.${kind}`)}
    </span>
  );
}

function DetailCell({ row }: { row: AlertRow }) {
  const { t } = useTranslation("data-health");
  const { detail } = row;
  if (detail.type === "anomaly") {
    const text = t("detail.anomaly", {
      rule: t(`rule.${detail.rule}`, { defaultValue: detail.rule }),
      observed: Number(detail.observed).toLocaleString("en-US", { maximumFractionDigits: 2 }),
      baseline: Number(detail.baseline).toLocaleString("en-US", { maximumFractionDigits: 2 }),
      ratio: toRatio(detail.observed, detail.baseline),
    });
    return <span className="num">{text}</span>;
  }
  if (detail.type === "gap") {
    const synced = detail.lastSyncedAt === null ? null : Date.parse(detail.lastSyncedAt);
    return (
      <span className="inline-flex items-center gap-1.5">
        <span>{t(`detail.pull.${detail.pull}`, { defaultValue: detail.pull })}</span>
        <span aria-hidden>·</span>
        <span>{t(detail.status === "gap_retrying" ? "detail.gapRetrying" : "detail.gapPending")}</span>
        <span className="num text-foreground-muted">
          {`· ${synced === null ? t("detail.neverSynced") : t("detail.lastSynced", { time: formatDateTime(synced) })}`}
        </span>
      </span>
    );
  }
  if (detail.type === "credential") {
    return (
      <span className="block w-72 py-1.5 text-label whitespace-normal xl:w-96">
        {credentialReason(t, detail.code) ?? t("detail.credential", { code: detail.code })}
      </span>
    );
  }
  if (detail.type === "aiKey") {
    const reason = t(`llmKeys.errorCode.${detail.code}`, { ns: "settingsConnections", defaultValue: detail.code });
    return (
      <span className="block w-72 py-1.5 text-label whitespace-normal xl:w-96">{t("detail.aiKey", { reason })}</span>
    );
  }
  const text = detail.entries.map(([key, value]) => `${key}: ${value}`).join(" · ");
  return (
    <span
      title={text}
      className="block max-w-[220px] truncate font-mono xl:max-w-[360px] text-label text-foreground-muted"
    >
      {text}
    </span>
  );
}

export function AlertsPanel({
  id,
  rows,
  counts,
  truncated,
  status,
  errorCode,
  onRetry,
  activeKind,
  onSelectKind,
  open,
  onOpenChange,
}: AlertsPanelProps) {
  const { t } = useTranslation("data-health");
  const { toast } = useToast();
  const release = useReleaseHold();
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pending, setPending] = useState<AlertRow | null>(null);
  const [seenKind, setSeenKind] = useState<AlertKind | null>(activeKind);
  if (seenKind !== activeKind) {
    setSeenKind(activeKind);
    setPageIndex(0);
  }

  const visible = useMemo(
    () =>
      sortAlertRows(
        rows.filter((row) => activeKind === null || row.kind === activeKind),
        toAlertSort(sort),
      ),
    [rows, activeKind, sort],
  );
  const lastPage = Math.max(0, Math.ceil(visible.length / PAGE_SIZE) - 1);
  const page = Math.min(pageIndex, lastPage);
  const shown = visible.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const totalOpen = KIND_ORDER.reduce((sum, kind) => sum + counts[kind], 0);
  const total = activeKind === null ? totalOpen : counts[activeKind];
  const partlyLoaded = truncated && status === "ready" && visible.length < total;

  const tabs = [
    { value: ALL, label: t("alerts.all"), count: totalOpen },
    ...KIND_ORDER.filter((kind) => counts[kind] > 0 || kind === activeKind).map((kind) => ({
      value: kind,
      label: t(`kind.${kind}`),
      count: counts[kind],
    })),
  ];

  const nameOf = (row: AlertRow): string | null =>
    row.kind === "ai_key_error" && row.subject !== null
      ? t(`providers.${row.subject}`, { ns: "settingsConnections", defaultValue: row.subject })
      : row.subject;
  const subjectOf = (row: AlertRow): string => nameOf(row) ?? t(`kind.${row.kind}`);

  const confirmRelease = (): void => {
    const target = pending;
    if (target?.holdId == null) return;
    const subject = subjectOf(target);
    const time = formatDateTime(target.time);
    release.mutate(target.holdId, {
      onSuccess: () => {
        toast({ kind: "success", message: t("release.success", { subject, time }) });
      },
      onError: (error: ApiError) => {
        const reason = t(`errors.${error.code}`, { defaultValue: t("errors.UNKNOWN_ERROR") });
        toast({ kind: "error", message: t("release.failed", { reason }) });
      },
      onSettled: () => {
        setPending(null);
      },
    });
  };

  const columns: DataTableColumn<AlertRow>[] = [
    { id: "kind", header: t("alerts.columns.kind"), sortable: true, cell: (row) => <KindBadge kind={row.kind} /> },
    {
      id: "subject",
      header: t("alerts.columns.subject"),
      grow: true,
      sortable: true,
      cell: (row) =>
        row.subject === null ? (
          <span className="text-foreground-subtle">—</span>
        ) : (
          <span className="flex min-w-0 items-baseline gap-1.5">
            {row.platform ? <span className="text-caption text-foreground-muted uppercase">{row.platform}</span> : null}
            <span className="truncate font-medium" title={subjectOf(row)}>
              {subjectOf(row)}
            </span>
          </span>
        ),
    },
    {
      id: "time",
      header: t("alerts.columns.time"),
      sortable: true,
      cell: (row) => <span className="num">{formatDateTime(row.time)}</span>,
    },
    { id: "detail", header: t("alerts.columns.detail"), cell: (row) => <DetailCell row={row} /> },
    {
      id: "action",
      header: t("alerts.columns.action"),
      align: "right",
      cell: (row) => {
        const action = KIND_ACTIONS[row.kind];
        if (action === "release" && row.holdId !== null && anomalyBlockingEnabled()) {
          return (
            <Button
              size="sm"
              aria-label={t("action.releaseLabel", { subject: subjectOf(row), time: formatDateTime(row.time) })}
              onClick={() => {
                setPending(row);
              }}
            >
              {t("action.release")}
            </Button>
          );
        }
        if (action === "autoRetry") {
          return <span className="text-foreground-muted">{t("action.autoRetry")}</span>;
        }
        return <KindActionLink kind={row.kind} />;
      },
    },
  ];

  const tableStatus = status;
  const emptyTitle = partlyLoaded
    ? t("alerts.notLoaded")
    : activeKind === null
      ? t("alerts.emptyTitle")
      : t("alerts.emptyKind");

  return (
    <AccordionPanel
      id={id}
      title={t("alerts.title")}
      badge={totalOpen === 0 ? null : <CountBadge tone="warning">{formatInteger(totalOpen)}</CountBadge>}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Tabs
        items={tabs}
        value={activeKind ?? ALL}
        onValueChange={(value) => {
          setPageIndex(0);
          onSelectKind(KIND_ORDER.find((kind) => kind === value) ?? null);
        }}
        ariaLabel={t("alerts.tabsLabel")}
      >
        <TabPanel value={activeKind ?? ALL} forceMount className="min-w-0">
          <DataTable
            caption={t("alerts.caption")}
            columns={columns}
            rows={shown}
            getRowId={(row) => row.id}
            status={tableStatus}
            sort={sort}
            onSortChange={(next) => {
              setSort(next);
              setPageIndex(0);
            }}
            onRetry={onRetry}
            emptyState={
              <EmptyState
                title={emptyTitle}
                description={activeKind === null && !partlyLoaded ? t("alerts.emptyDescription") : undefined}
              />
            }
            pagination={
              visible.length > PAGE_SIZE
                ? {
                    from: page * PAGE_SIZE + 1,
                    to: page * PAGE_SIZE + shown.length,
                    total: visible.length,
                    hasPrevious: page > 0,
                    hasNext: page < lastPage,
                    onPrevious: () => {
                      setPageIndex(page - 1);
                    },
                    onNext: () => {
                      setPageIndex(page + 1);
                    },
                  }
                : undefined
            }
          />
          {partlyLoaded ? (
            <p className="px-3 py-3 text-caption text-foreground-muted">
              {t("alerts.partlyLoaded", { loaded: formatInteger(visible.length), total: formatInteger(total) })}
            </p>
          ) : null}
          {status === "error" && errorCode ? (
            <p className="px-3 pb-3 text-center">
              <code className="rounded-badge bg-surface-muted px-1.5 py-0.5 font-mono text-caption">{errorCode}</code>
            </p>
          ) : null}
        </TabPanel>
      </Tabs>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(next) => {
          if (!next) setPending(null);
        }}
        title={t("release.title")}
        description={
          pending
            ? t("release.description", { subject: subjectOf(pending), time: formatDateTime(pending.time) })
            : undefined
        }
        confirmLabel={t("release.confirm")}
        loading={release.isPending}
        onConfirm={confirmRelease}
      />
    </AccordionPanel>
  );
}
