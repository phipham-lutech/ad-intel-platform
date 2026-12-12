import { KeyRound, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";

import { useCredentials } from "./api";
import { CredentialDrawer } from "./CredentialDrawer";
import { formatDateTime, StatusPill, tableStatus } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { StatusTone } from "./form-kit";
import type { StepUpApi } from "./form-kit";

const STATUS_TONE: Record<Schemas["CredentialStatus"], StatusTone> = {
  active: "success",
  error: "danger",
  disabled: "neutral",
};

interface CredentialsPanelProps {
  canManage: boolean;
  stepUp: StepUpApi;
}

export function CredentialsPanel({ canManage, stepUp }: CredentialsPanelProps) {
  const { t } = useTranslation("settingsConnections");
  const query = useCredentials();
  const [drawer, setDrawer] = useState<{ existing: Schemas["Credential"] | null } | null>(null);

  const columns = useMemo<DataTableColumn<Schemas["Credential"]>[]>(
    () => [
      { id: "provider", header: t("credentials.columns.provider"), cell: (row) => t(`providers.${row.provider}`) },
      { id: "label", header: t("credentials.columns.label"), cell: (row) => row.label },
      {
        id: "status",
        header: t("credentials.columns.status"),
        cell: (row) => (
          <span className="inline-flex items-center gap-2">
            <StatusPill tone={STATUS_TONE[row.status]}>{t(`credentials.status.${row.status}`)}</StatusPill>
            {row.status === "error" && row.last_error_code ? (
              <code className="font-mono text-caption text-destructive">{row.last_error_code}</code>
            ) : null}
          </span>
        ),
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
              cell: (row: Schemas["Credential"]) => (
                <Button
                  variant="ghost"
                  aria-label={t("credentials.replaceFor", { label: row.label })}
                  onClick={() => {
                    setDrawer({ existing: row });
                  }}
                >
                  {t("credentials.replace")}
                </Button>
              ),
            },
          ]
        : []),
    ],
    [t, canManage],
  );

  return (
    <Panel
      title={t("credentials.title")}
      bodyClassName="p-0"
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
    </Panel>
  );
}
