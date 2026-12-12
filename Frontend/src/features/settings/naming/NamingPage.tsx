import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { Skeleton } from "../../../components/Skeleton";
import { formatDateTime, SettingsFrame, StatusPill, tableStatus, useCan, useStepUp } from "../connections/form-kit";

import { useNamingAccounts, useNamingConventions } from "./api";
import { NamingDrawer } from "./NamingDrawer";
import { NamingPreviewPanel } from "./NamingPreviewPanel";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { StatusTone } from "../connections/form-kit";

const STATUS_TONE: Record<Schemas["NamingConventionStatus"], StatusTone> = {
  draft: "neutral",
  active: "success",
  retired: "neutral",
};

export function NamingPage() {
  const { t } = useTranslation("settingsNaming");
  const { allowed, readOnly } = useCan("connections.manage");
  const stepUp = useStepUp();
  const accounts = useNamingAccounts();
  const [chosen, setChosen] = useState<string | null>(null);
  const accountId = chosen ?? accounts.data?.[0]?.id ?? null;
  const versions = useNamingConventions(accountId);
  const [drawerBase, setDrawerBase] = useState<{ base: Schemas["NamingConvention"] | null } | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const rows = useMemo(
    () => [...(versions.data ?? [])].sort((left, right) => right.version - left.version),
    [versions.data],
  );
  const activeVersion = rows.find((row) => row.status === "active") ?? rows[0] ?? null;
  const selectedPreview = rows.find((row) => row.id === previewId)?.id ?? activeVersion?.id ?? "";

  const columns = useMemo<DataTableColumn<Schemas["NamingConvention"]>[]>(
    () => [
      { id: "version", header: t("versions.columns.version"), cell: (row) => `v${String(row.version)}` },
      {
        id: "separator",
        header: t("versions.columns.separator"),
        cell: (row) => <code className="font-mono">{row.separator}</code>,
      },
      {
        id: "fields",
        header: t("versions.columns.fields"),
        cell: (row) => (
          <span className="font-mono text-caption">
            {[...row.fields]
              .sort((a, b) => a.position - b.position)
              .map((field) => field.attribute)
              .join(` ${row.separator} `)}
          </span>
        ),
      },
      {
        id: "status",
        header: t("versions.columns.status"),
        cell: (row) => <StatusPill tone={STATUS_TONE[row.status]}>{t(`versions.status.${row.status}`)}</StatusPill>,
      },
      { id: "createdAt", header: t("versions.columns.createdAt"), cell: (row) => formatDateTime(row.created_at) ?? "" },
    ],
    [t],
  );

  const openNew = (base: Schemas["NamingConvention"] | null): void => {
    setDrawerBase({ base });
  };

  let body;
  if (accounts.isPending) {
    body = <Skeleton className="h-40 w-full" />;
  } else if (accounts.isError) {
    body = (
      <Panel title={t("account.label")}>
        <ErrorState onRetry={() => void accounts.refetch()} />
      </Panel>
    );
  } else if (accountId === null) {
    body = (
      <Panel title={t("account.label")}>
        <EmptyState title={t("account.none")} description={t("account.noneHint")} />
      </Panel>
    );
  } else {
    body = (
      <>
        <Panel
          title={t("versions.title")}
          bodyClassName="p-0"
          actions={
            <>
              <SelectField
                label={t("account.label")}
                value={accountId}
                options={accounts.data.map((account) => ({ value: account.id, label: account.name }))}
                onChange={(id) => {
                  setChosen(id);
                  setPreviewId(null);
                }}
              />
              {allowed ? (
                <Button
                  onClick={() => {
                    openNew(activeVersion);
                  }}
                >
                  <Plus aria-hidden="true" className="size-4" />
                  {t("versions.add")}
                </Button>
              ) : null}
            </>
          }
        >
          <DataTable
            caption={t("versions.caption")}
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            rowLabel={(row) => `v${String(row.version)}`}
            status={tableStatus(versions)}
            onRetry={() => void versions.refetch()}
            emptyState={
              <EmptyState
                title={t("versions.empty")}
                description={t("versions.emptyHint")}
                action={
                  allowed ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        openNew(null);
                      }}
                    >
                      {t("versions.add")}
                    </Button>
                  ) : undefined
                }
              />
            }
          />
          <p className="border-t border-border px-4 py-2.5 text-label font-normal text-foreground-muted">
            {t("versions.immutable")}
          </p>
        </Panel>
        {rows.length > 0 ? (
          <NamingPreviewPanel versions={rows} selectedId={selectedPreview} onSelect={setPreviewId} />
        ) : null}
      </>
    );
  }

  return (
    <SettingsFrame title={t("title")} readOnlyNote={readOnly}>
      {body}
      {drawerBase && accountId !== null ? (
        <NamingDrawer
          adAccountId={accountId}
          base={drawerBase.base}
          stepUp={stepUp}
          onClose={() => {
            setDrawerBase(null);
          }}
        />
      ) : null}
      {stepUp.dialog}
    </SettingsFrame>
  );
}
