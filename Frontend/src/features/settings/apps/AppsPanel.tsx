import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { StatusPill, tableStatus } from "../connections/form-kit";

import { AdjustTokenDialog } from "./AdjustTokenDialog";
import { useAdjustMappings, useAllApps } from "./api";
import { AppDrawer } from "./AppDrawer";
import { RevenueDrawer } from "./RevenueDrawer";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

interface AdjustToken {
  token: string | null;
  source: Schemas["AdjustTokenSource"] | null;
}

type Overlay =
  | { kind: "app"; app: Schemas["App"] | null }
  | { kind: "token"; app: Schemas["App"] }
  | { kind: "revenue"; app: Schemas["App"] };

export function AppsPanel({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const apps = useAllApps();
  const mappings = useAdjustMappings();
  const [overlay, setOverlay] = useState<Overlay | null>(null);

  const tokenOf = useMemo(() => {
    const byApp = new Map((mappings.data ?? []).map((mapping) => [mapping.app_id, mapping]));
    return (app: Schemas["App"]): AdjustToken => {
      const mapping = byApp.get(app.id);
      return mapping === undefined
        ? { token: app.adjust_app_token, source: app.adjust_token_source }
        : { token: mapping.adjust_app_token, source: mapping.adjust_token_source };
    };
  }, [mappings.data]);

  const columns = useMemo<DataTableColumn<Schemas["App"]>[]>(
    () => [
      { id: "name", header: t("apps.columns.name"), cell: (row) => <span className="font-medium">{row.name}</span> },
      {
        id: "storeId",
        header: t("apps.columns.storeId"),
        cell: (row) => <span className="font-mono text-caption">{row.store_id}</span>,
      },
      { id: "os", header: t("apps.columns.os"), cell: (row) => tc(`os.${row.os}`) },
      {
        id: "monetization",
        header: t("apps.columns.monetization"),
        cell: (row) =>
          row.monetization === null ? (
            <span className="inline-flex items-center gap-2" title={t("apps.monetizationUnsetHint")}>
              <StatusPill tone="warning">{t("apps.monetizationUnset")}</StatusPill>
              <span className="sr-only">{t("apps.monetizationUnsetHint")}</span>
            </span>
          ) : (
            t(`monetization.${row.monetization}`)
          ),
      },
      { id: "cohortAge", header: t("apps.columns.cohortAge"), cell: (row) => row.cohort_primary_age.toUpperCase() },
      {
        id: "adjust",
        header: t("apps.columns.adjust"),
        cell: (row) => {
          const { token, source } = tokenOf(row);
          return (
            <span className="inline-flex items-center gap-2">
              {token === null ? (
                <span className="text-foreground-muted" title={t("apps.noTokenHint")}>
                  {t("apps.noToken")}
                  <span className="sr-only">. {t("apps.noTokenHint")}</span>
                </span>
              ) : (
                <>
                  <span className="font-mono text-caption">{token}</span>
                  {source === "auto" ? (
                    <span title={t("apps.autoTokenHint")}>
                      <StatusPill tone="neutral">{t("apps.autoToken")}</StatusPill>
                      <span className="sr-only">. {t("apps.autoTokenHint")}</span>
                    </span>
                  ) : null}
                </>
              )}
              {canManage ? (
                <Button
                  variant="ghost"
                  aria-label={t("adjust.dialogTitle", { name: `${row.name} (${tc(`os.${row.os}`)})` })}
                  onClick={() => {
                    setOverlay({ kind: "token", app: row });
                  }}
                >
                  {token === null ? t("adjust.set") : t("adjust.change")}
                </Button>
              ) : null}
            </span>
          );
        },
      },
      ...(canManage
        ? [
            {
              id: "actions",
              header: t("apps.columns.actions"),
              align: "right" as const,
              cell: (row: Schemas["App"]) => (
                <span className="inline-flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    aria-label={t("revenue.openFor", { name: row.name })}
                    onClick={() => {
                      setOverlay({ kind: "revenue", app: row });
                    }}
                  >
                    {t("revenue.open")}
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={t("apps.editFor", { name: row.name })}
                    onClick={() => {
                      setOverlay({ kind: "app", app: row });
                    }}
                  >
                    {t("apps.edit")}
                  </Button>
                </span>
              ),
            },
          ]
        : []),
    ],
    [t, tc, canManage, tokenOf],
  );

  const addApp = (): void => {
    setOverlay({ kind: "app", app: null });
  };

  return (
    <Panel
      title={t("apps.title")}
      bodyClassName="p-0"
      actions={
        canManage ? (
          <Button onClick={addApp}>
            <Plus aria-hidden="true" className="size-4" />
            {t("apps.add")}
          </Button>
        ) : null
      }
    >
      <DataTable
        caption={t("apps.caption")}
        columns={columns}
        rows={apps.data ?? []}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        status={tableStatus(apps)}
        onRetry={() => void apps.refetch()}
        emptyState={
          <EmptyState
            title={t("apps.empty")}
            description={t("apps.emptyHint")}
            action={
              canManage ? (
                <Button variant="secondary" onClick={addApp}>
                  {t("apps.add")}
                </Button>
              ) : undefined
            }
          />
        }
      />
      {overlay?.kind === "app" ? (
        <AppDrawer
          key={overlay.app?.id ?? "new"}
          existing={overlay.app}
          onClose={() => {
            setOverlay(null);
          }}
        />
      ) : null}
      {overlay?.kind === "revenue" ? (
        <RevenueDrawer
          key={overlay.app.id}
          app={overlay.app}
          onClose={() => {
            setOverlay(null);
          }}
        />
      ) : null}
      {overlay?.kind === "token" ? (
        <AdjustTokenDialog
          key={overlay.app.id}
          app={overlay.app}
          onClose={() => {
            setOverlay(null);
          }}
        />
      ) : null}
    </Panel>
  );
}
