import { KeyRound, Loader2, Plug, Plus, Power, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { ConfirmDialog } from "../../../components/Dialog";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { useToast } from "../../../components/Toast";

import { useCredentials, useDeleteCredential, useUpdateCredential } from "./api";
import { CredentialDrawer } from "./CredentialDrawer";
import { credentialReason, platformCode } from "./credentialReason";
import { errorMessage, formatDateTime, IdentityCell, isCancelled, StatusPill, tableStatus } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { StatusTone } from "./form-kit";
import type { StepUpApi } from "./form-kit";

type Credential = Schemas["Credential"];

const STATUS_TONE: Record<Schemas["CredentialStatus"], StatusTone> = {
  active: "success",
  error: "danger",
  disabled: "neutral",
};

// The badge alone leaves the admin guessing, so a broken credential also says since when, why and what to do.
function StatusCell({ row }: { row: Credential }) {
  const { t } = useTranslation("settingsConnections");
  const code = row.status === "error" ? row.last_error_code : null;
  const reason = code === null ? null : credentialReason(t, code);
  const since = row.status === "error" ? formatDateTime(row.last_error_at) : null;
  return (
    <span className="inline-flex flex-col items-start gap-0.5 py-1.5">
      <span className="inline-flex items-center gap-2">
        <StatusPill tone={STATUS_TONE[row.status]}>{t(`credentials.status.${row.status}`)}</StatusPill>
        {since === null ? null : (
          <span className="num text-label font-normal text-foreground-muted">
            {t("credentials.errorSince", { time: since })}
          </span>
        )}
      </span>
      {reason === null ? null : <span className="block w-80 text-label font-normal whitespace-normal">{reason}</span>}
      {code === null ? null : <code className="font-mono text-label font-normal text-foreground-muted">{code}</code>}
    </span>
  );
}

interface CredentialsPanelProps {
  canManage: boolean;
  stepUp: StepUpApi;
}

export function CredentialsPanel({ canManage, stepUp }: CredentialsPanelProps) {
  const { t } = useTranslation("settingsConnections");
  const query = useCredentials();
  const { toast } = useToast();
  const update = useUpdateCredential();
  const remove = useDeleteCredential(stepUp);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Credential | null>(null);
  const [drawer, setDrawer] = useState<{ existing: Credential | null } | null>(null);

  const fail = (error: unknown): void => {
    if (isCancelled(error)) return;
    const code = platformCode(error);
    toast({ message: (code && credentialReason(t, code)) ?? errorMessage(t, error), kind: "error" });
  };

  const toggle = (row: Credential): void => {
    if (busyId !== null) return;
    const turnOn = row.status !== "active";
    setBusyId(row.id);
    update.mutate(
      { id: row.id, body: { status: turnOn ? "active" : "disabled" } },
      {
        onSuccess: () => {
          toast({ message: t(turnOn ? "credentials.toast.enabled" : "credentials.toast.disabled"), kind: "success" });
        },
        onError: fail,
        onSettled: () => {
          setBusyId(null);
        },
      },
    );
  };

  const columns = useMemo<DataTableColumn<Credential>[]>(
    () => [
      {
        id: "label",
        header: t("credentials.columns.label"),
        grow: true,
        cell: (row) => <IdentityCell icon={Plug} name={row.label} detail={t(`providers.${row.provider}`)} />,
      },
      {
        id: "status",
        header: t("credentials.columns.status"),
        cell: (row) => <StatusCell row={row} />,
      },
      {
        id: "rotatedAt",
        header: t("credentials.columns.rotatedAt"),
        cell: (row) => formatDateTime(row.rotated_at) ?? t("credentials.never"),
      },
      ...(canManage
        ? [
            {
              id: "actions",
              header: t("credentials.columns.actions"),
              align: "right" as const,
              cell: (row: Credential) => {
                const item = (name: string, Icon: typeof Power, onClick: () => void, pending = false) => {
                  const label = t(name, { label: row.label });
                  return (
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      aria-label={label}
                      title={label}
                      disabled={busyId !== null && busyId !== row.id}
                      aria-busy={pending || undefined}
                      onClick={onClick}
                    >
                      {/* Not Button's `loading`: that disables the button, which drops keyboard focus. */}
                      {pending ? (
                        <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
                      ) : (
                        <Icon aria-hidden="true" className="size-4" />
                      )}
                    </Button>
                  );
                };
                return (
                  <span className="inline-flex items-center justify-end gap-0.5">
                    {item(
                      row.status === "active" ? "credentials.actions.disable" : "credentials.actions.enable",
                      Power,
                      () => {
                        toggle(row);
                      },
                      busyId === row.id,
                    )}
                    {item("credentials.actions.replace", RefreshCw, () => {
                      setDrawer({ existing: row });
                    })}
                    {item("credentials.actions.delete", Trash2, () => {
                      setDeleting(row);
                    })}
                  </span>
                );
              },
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toggle reads busyId and stable mutation handles
    [t, canManage, busyId],
  );

  return (
    <Panel
      title={t("credentials.title")}
      headingLevel={3}
      actions={
        canManage ? (
          <Button
            onClick={() => {
              setDrawer({ existing: null });
            }}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("credentials.add")}
          </Button>
        ) : null
      }
    >
      <DataTable
        caption={t("credentials.caption")}
        columns={columns}
        rows={query.data ?? []}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.label}
        status={tableStatus(query)}
        onRetry={() => void query.refetch()}
        emptyState={
          <EmptyState
            title={t("credentials.empty")}
            description={t("credentials.emptyHint")}
            action={
              canManage ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setDrawer({ existing: null });
                  }}
                >
                  <KeyRound aria-hidden="true" className="size-4" />
                  {t("credentials.add")}
                </Button>
              ) : undefined
            }
          />
        }
      />
      {drawer ? (
        <CredentialDrawer
          key={drawer.existing?.id ?? "new"}
          open
          existing={drawer.existing}
          stepUp={stepUp}
          onOpenChange={(open) => {
            if (!open) setDrawer(null);
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("credentials.delete.title", { label: deleting.label })}
          description={t("credentials.delete.description")}
          confirmLabel={t("credentials.delete.confirm")}
          destructive
          loading={remove.isPending}
          onConfirm={() => {
            remove.mutate(deleting.id, {
              onSuccess: () => {
                toast({ message: t("credentials.toast.deleted"), kind: "success" });
                setDeleting(null);
              },
              onError: fail,
            });
          }}
        />
      ) : null}
    </Panel>
  );
}
