import { KeyRound, Pencil, Plus, Power, RefreshCw, Stethoscope, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { ConfirmDialog } from "../../../components/Dialog";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { useToast } from "../../../components/Toast";

import { useDeleteLlmKey, useLlmKeys, useTestLlmKey, useUpdateLlmKey } from "./api";
import { errorMessage, formatDateTime, isCancelled, StatusPill, tableStatus } from "./form-kit";
import { LlmKeyDrawer } from "./LlmKeyDrawer";
import { LlmKeyEditDrawer } from "./LlmKeyEditDrawer";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { StatusTone, StepUpApi } from "./form-kit";

type LlmKey = Schemas["LlmKey"];

const STATUS_TONE: Record<Schemas["LlmKeyStatus"], StatusTone> = {
  active: "success",
  cooling: "warning",
  error: "danger",
  inactive: "neutral",
};

const number = new Intl.NumberFormat("vi-VN");

type Dialog =
  { kind: "add" } | { kind: "replace"; key: LlmKey } | { kind: "edit"; key: LlmKey } | { kind: "delete"; key: LlmKey };

interface LlmKeysPanelProps {
  canManage: boolean;
  stepUp: StepUpApi;
}

export function LlmKeysPanel({ canManage, stepUp }: LlmKeysPanelProps) {
  const { t } = useTranslation("settingsConnections");
  const { toast } = useToast();
  const query = useLlmKeys();
  const update = useUpdateLlmKey();
  const test = useTestLlmKey();
  const remove = useDeleteLlmKey(stepUp);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fail = (error: unknown): void => {
    if (!isCancelled(error)) toast({ message: errorMessage(t, error), kind: "error" });
  };

  const toggle = (row: LlmKey): void => {
    const turnOn = row.status !== "active";
    setBusyId(row.id);
    update.mutate(
      { id: row.id, body: { status: turnOn ? "active" : "inactive" } },
      {
        onSuccess: () => {
          toast({ message: t(turnOn ? "llmKeys.toast.enabled" : "llmKeys.toast.disabled"), kind: "success" });
        },
        onError: fail,
        onSettled: () => {
          setBusyId(null);
        },
      },
    );
  };

  const runTest = (row: LlmKey): void => {
    setBusyId(row.id);
    test.mutate(row.id, {
      onSuccess: (result) => {
        if (result.status === "error" && result.last_error_code !== null) {
          toast({
            message: t("llmKeys.toast.testFailed", { reason: t(`llmKeys.errorCode.${result.last_error_code}`) }),
            kind: "error",
          });
          return;
        }
        toast({ message: t("llmKeys.toast.tested"), kind: "success" });
      },
      onError: fail,
      onSettled: () => {
        setBusyId(null);
      },
    });
  };

  const columns = useMemo<DataTableColumn<LlmKey>[]>(
    () => [
      { id: "provider", header: t("llmKeys.columns.provider"), cell: (row) => t(`providers.${row.provider}`) },
      {
        id: "label",
        header: t("llmKeys.columns.label"),
        grow: true,
        cell: (row) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{row.label}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-caption text-foreground-muted">
              <span className="font-mono">••••{row.key_last4}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate font-mono">{row.model}</span>
            </span>
          </span>
        ),
      },
      {
        id: "status",
        header: t("llmKeys.columns.status"),
        cell: (row) => {
          const until = row.status === "cooling" ? formatDateTime(row.cooldown_until) : null;
          const reason = row.last_error_code ? t(`llmKeys.errorCode.${row.last_error_code}`) : null;
          return (
            <span className="inline-flex flex-col items-start gap-0.5">
              <StatusPill tone={STATUS_TONE[row.status]}>{t(`llmKeys.status.${row.status}`)}</StatusPill>
              {until !== null || (reason !== null && row.status !== "active" && row.status !== "inactive") ? (
                <span className="block max-w-56 text-caption text-foreground-muted">
                  {[until === null ? null : t("llmKeys.coolingUntil", { time: until }), reason]
                    .filter((part) => part !== null)
                    .join(" · ")}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: "usage",
        header: t("llmKeys.columns.usage"),
        align: "right",
        cell: (row) => (
          <span
            className="font-mono tabular-nums"
            title={t("llmKeys.usageLabel", { used: row.used_today, limit: row.rpd_limit })}
          >
            {t("llmKeys.usage", { used: number.format(row.used_today), limit: number.format(row.rpd_limit) })}
          </span>
        ),
      },
      {
        id: "lastTested",
        header: t("llmKeys.columns.lastTested"),
        cell: (row) => formatDateTime(row.last_tested_at) ?? t("llmKeys.never"),
      },
      ...(canManage
        ? [
            {
              id: "actions",
              header: t("llmKeys.columns.actions"),
              align: "right" as const,
              cell: (row: LlmKey) => {
                const busy = busyId === row.id;
                const toggleKey = row.status === "active" ? "llmKeys.actions.disable" : "llmKeys.actions.enable";
                const item = (name: string, icon: typeof Power, onClick: () => void, loading = false) => {
                  const Icon = icon;
                  const label = t(name, { label: row.label });
                  return (
                    <Button
                      variant="ghost"
                      iconOnly
                      aria-label={label}
                      title={label}
                      disabled={busyId !== null && !busy}
                      loading={loading}
                      onClick={onClick}
                    >
                      {loading ? null : <Icon aria-hidden="true" className="size-4" />}
                    </Button>
                  );
                };
                return (
                  <span className="inline-flex items-center justify-end gap-0.5">
                    {item(
                      "llmKeys.actions.test",
                      Stethoscope,
                      () => {
                        runTest(row);
                      },
                      busy && test.isPending,
                    )}
                    {item(
                      toggleKey,
                      Power,
                      () => {
                        toggle(row);
                      },
                      busy && update.isPending,
                    )}
                    {item("llmKeys.actions.edit", Pencil, () => {
                      setDialog({ kind: "edit", key: row });
                    })}
                    {item("llmKeys.actions.replace", RefreshCw, () => {
                      setDialog({ kind: "replace", key: row });
                    })}
                    {item("llmKeys.actions.delete", Trash2, () => {
                      setDialog({ kind: "delete", key: row });
                    })}
                  </span>
                );
              },
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toggle and runTest only read stable mutation handles
    [t, canManage, busyId, test.isPending, update.isPending],
  );

  const close = (open: boolean): void => {
    if (!open) setDialog(null);
  };

  return (
    <Panel
      title={t("llmKeys.title")}
      bodyClassName="p-0"
      actions={
        canManage ? (
          <Button
            onClick={() => {
              setDialog({ kind: "add" });
            }}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("llmKeys.add")}
          </Button>
        ) : null
      }
    >
      <p className="border-b border-border px-4 py-3 text-table text-foreground-muted">{t("llmKeys.intro")}</p>
      <DataTable
        caption={t("llmKeys.caption")}
        columns={columns}
        rows={query.data ?? []}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.label}
        status={tableStatus(query)}
        onRetry={() => void query.refetch()}
        emptyState={
          <EmptyState
            title={t("llmKeys.empty")}
            description={t("llmKeys.emptyHint")}
            action={
              canManage ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setDialog({ kind: "add" });
                  }}
                >
                  <KeyRound aria-hidden="true" className="size-4" />
                  {t("llmKeys.add")}
                </Button>
              ) : undefined
            }
          />
        }
      />
      {dialog?.kind === "add" ? (
        <LlmKeyDrawer key="new" open existing={null} stepUp={stepUp} onOpenChange={close} />
      ) : null}
      {dialog?.kind === "replace" ? (
        <LlmKeyDrawer key={dialog.key.id} open existing={dialog.key} stepUp={stepUp} onOpenChange={close} />
      ) : null}
      {dialog?.kind === "edit" ? (
        <LlmKeyEditDrawer key={dialog.key.id} open llmKey={dialog.key} onOpenChange={close} />
      ) : null}
      {dialog?.kind === "delete" ? (
        <ConfirmDialog
          open
          onOpenChange={close}
          title={t("llmKeys.delete.title", { label: dialog.key.label })}
          description={t("llmKeys.delete.description")}
          confirmLabel={t("llmKeys.delete.confirm")}
          destructive
          loading={remove.isPending}
          onConfirm={() => {
            remove.mutate(dialog.key.id, {
              onSuccess: () => {
                toast({ message: t("llmKeys.toast.deleted"), kind: "success" });
                setDialog(null);
              },
              onError: fail,
            });
          }}
        />
      ) : null}
    </Panel>
  );
}
