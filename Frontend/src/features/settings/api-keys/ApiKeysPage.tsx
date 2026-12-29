import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { ConfirmDialog } from "../../../components/Dialog";
import { EmptyState } from "../../../components/EmptyState";
import { Badge } from "../access/fields";
import { formatDateTime } from "../access/format";
import { useAccessActions, useApiKeys } from "../access/queries";
import { useRunAction } from "../access/StepUp";
import { SettingsPane } from "../connections/form-kit";

import { CreateKeyDialog } from "./CreateKeyDialog";
import { SecretDialog } from "./SecretDialog";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type ApiKey = Schemas["ApiKey"];

export function ApiKeysPage() {
  const { t } = useTranslation("settingsAccess");
  const keys = useApiKeys();
  const actions = useAccessActions();
  const run = useRunAction();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [busy, setBusy] = useState(false);
  const status = keys.isPending ? "loading" : keys.isError ? "error" : "ready";

  const revoke = async (): Promise<void> => {
    if (revoking === null) return;
    setBusy(true);
    const result = await run(() => actions.revokeApiKey(revoking.id), t("apiKeys.revoked"));
    setBusy(false);
    if (result.ok) setRevoking(null);
  };

  const columns: DataTableColumn<ApiKey>[] = [
    {
      id: "name",
      header: t("apiKeys.col.name"),
      grow: true,
      cell: (key) => (
        <span className="block truncate font-semibold" title={key.name}>
          {key.name}
        </span>
      ),
    },
    {
      id: "prefix",
      header: t("apiKeys.col.prefix"),
      cell: (key) => <span className="font-mono text-label">{key.prefix}</span>,
    },
    { id: "scopes", header: t("apiKeys.col.scopes"), cell: (key) => key.scopes.join(", ") },
    {
      id: "status",
      header: t("apiKeys.col.status"),
      cell: (key) =>
        key.revoked_at === null ? (
          <Badge tone="success">{t("apiKeys.statusActive")}</Badge>
        ) : (
          <Badge>{t("apiKeys.statusRevoked")}</Badge>
        ),
    },
    {
      id: "lastUsed",
      header: t("apiKeys.col.lastUsed"),
      align: "right",
      cell: (key) => (key.last_used_at === null ? t("apiKeys.neverUsed") : formatDateTime(key.last_used_at)),
    },
    { id: "created", header: t("apiKeys.col.created"), align: "right", cell: (key) => formatDateTime(key.created_at) },
    {
      id: "actions",
      align: "right",
      header: t("apiKeys.col.actions"),
      cell: (key) =>
        key.revoked_at === null ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("apiKeys.revokeAria", { name: key.name })}
            onClick={() => {
              setRevoking(key);
            }}
          >
            {t("action.revoke")}
          </Button>
        ) : null,
    },
  ];

  return (
    <SettingsPane
      section="apiKeys"
      actions={
        <Button
          className="max-sm:w-full"
          onClick={() => {
            setCreating(true);
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          {t("apiKeys.add")}
        </Button>
      }
    >
      <DataTable
        caption={t("apiKeys.caption")}
        columns={columns}
        rows={keys.data ?? []}
        getRowId={(key) => key.id}
        rowLabel={(key) => key.name}
        status={status}
        onRetry={() => {
          void keys.refetch();
        }}
        emptyState={<EmptyState title={t("apiKeys.empty")} />}
      />
      <CreateKeyDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(created) => {
          setSecret(created.secret);
        }}
      />
      <SecretDialog
        secret={secret}
        onClose={() => {
          setSecret(null);
        }}
      />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={t("apiKeys.revokeTitle", { name: revoking?.name ?? "" })}
        description={t("apiKeys.revokeBody")}
        confirmLabel={t("action.revoke")}
        destructive
        loading={busy}
        onConfirm={() => {
          void revoke();
        }}
      />
    </SettingsPane>
  );
}
