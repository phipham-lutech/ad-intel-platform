import { CircleDollarSign, Pencil, Plus, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { useToast } from "../../../components/Toast";
import { errorCode, errorMessage, StatusPill, tableStatus } from "../connections/form-kit";

import { AdjustSyncDialog } from "./AdjustSyncDialog";
import { AdjustTokenDialog } from "./AdjustTokenDialog";
import { useAdjustMappings, useAllApps, useSyncAdjustTokens } from "./api";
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
  | { kind: "revenue"; app: Schemas["App"] }
  | { kind: "sync"; result: Schemas["AdjustTokenSync"] };

export function AppsPanel({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const apps = useAllApps();
  const mappings = useAdjustMappings();
  const sync = useSyncAdjustTokens();
  const { toast } = useToast();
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

  // Apps without an Adjust app token first; each group keeps the API's name order.
  const { rows, unmappedCount } = useMemo(() => {
    const all = apps.data ?? [];
    const unmapped = all.filter((app) => tokenOf(app).token === null);
    const mapped = all.filter((app) => tokenOf(app).token !== null);
    return { rows: [...unmapped, ...mapped], unmappedCount: unmapped.length };
  }, [apps.data, tokenOf]);

  const columns = useMemo<DataTableColumn<Schemas["App"]>[]>(
    () => [
      {
        id: "name",
        header: t("apps.columns.name"),
        grow: true,
        sticky: true,
        className: "max-w-0 min-w-[200px] py-1",
        cell: (row) => (
          <div className="min-w-0 max-w-[480px]">
            <div className="truncate font-semibold" title={row.name}>
              {row.name}
            </div>
            <div className="truncate text-label font-normal text-foreground-muted" title={row.store_id}>
              <span className="font-mono">{row.store_id}</span> · {tc(`os.${row.os}`)}
            </div>
          </div>
        ),
      },
      {
        id: "adAccounts",
        header: t("apps.columns.adAccounts"),
        className: "py-1",
        cell: (row) => <AdAccountList accounts={row.ad_accounts} />,
      },
      {
        id: "campaigns",
        header: t("apps.columns.campaigns"),
        align: "right",
        cell: (row) => <span className="num">{row.campaign_count}</span>,
      },
      {
        id: "monetization",
        header: t("apps.columns.monetization"),
        cell: (row) => (
          <span className="flex flex-col items-start gap-0.5 py-1">
            {row.monetization === null ? (
              <span title={t("apps.monetizationUnsetHint")}>
                <StatusPill tone="warning">{t("apps.monetizationUnset")}</StatusPill>
                <span className="sr-only">{t("apps.monetizationUnsetHint")}</span>
              </span>
            ) : (
              <span>{t(`monetization.${row.monetization}`)}</span>
            )}
            <span className="text-label font-normal text-foreground-muted">
              {t("apps.cohortAge", { age: row.cohort_primary_age.toUpperCase() })}
            </span>
          </span>
        ),
      },
      {
        id: "adjust",
        header: t("apps.columns.adjust"),
        cell: (row) => {
          const { token, source } = tokenOf(row);
          return (
            <span className="inline-flex items-center gap-1">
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
                  size="sm"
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
      {
        id: "status",
        header: t("apps.columns.status"),
        cell: (row) => <Readiness missing={missingSetup(row, tokenOf(row).token)} />,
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
                    size="sm"
                    iconOnly
                    title={t("revenue.open")}
                    aria-label={t("revenue.openFor", { name: row.name })}
                    onClick={() => {
                      setOverlay({ kind: "revenue", app: row });
                    }}
                  >
                    <CircleDollarSign aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    title={t("apps.edit")}
                    aria-label={t("apps.editFor", { name: row.name })}
                    onClick={() => {
                      setOverlay({ kind: "app", app: row });
                    }}
                  >
                    <Pencil aria-hidden="true" className="size-4" />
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

  const syncTokens = (): void => {
    sync.mutate(undefined, {
      onSuccess: (result) => {
        setOverlay({ kind: "sync", result });
      },
      onError: (error) => {
        const message = t(`sync.errors.${errorCode(error) ?? ""}`, { defaultValue: errorMessage(t, error) });
        toast({ message, kind: "error" });
      },
    });
  };

  return (
    <Panel
      title={t("apps.title")}
      headingLevel={3}
      badge={
        unmappedCount === 0 ? null : (
          <span title={t("apps.noTokenHint")}>
            <StatusPill tone="warning">{t("apps.unmappedCount", { count: unmappedCount })}</StatusPill>
          </span>
        )
      }
      actions={
        canManage ? (
          <>
            {unmappedCount > 0 ? (
              <Button variant="secondary" loading={sync.isPending} title={t("sync.actionHint")} onClick={syncTokens}>
                {sync.isPending ? null : <RefreshCw aria-hidden="true" className="size-4" />}
                {t("sync.action")}
              </Button>
            ) : null}
            <Button onClick={addApp}>
              <Plus aria-hidden="true" className="size-4" />
              {t("apps.add")}
            </Button>
          </>
        ) : null
      }
    >
      <DataTable
        caption={t("apps.caption")}
        pageSize={25}
        columns={columns}
        rows={rows}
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
      {overlay?.kind === "sync" ? (
        <AdjustSyncDialog
          result={overlay.result}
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

type SetupGap = "monetization" | "adjust" | "campaigns";

const missingSetup = (app: Schemas["App"], token: string | null): SetupGap[] => [
  ...(app.monetization === null ? (["monetization"] as const) : []),
  ...(token === null ? (["adjust"] as const) : []),
  ...(app.campaign_count === 0 ? (["campaigns"] as const) : []),
];

function Readiness({ missing }: { missing: SetupGap[] }) {
  const { t } = useTranslation("settingsApps");
  if (missing.length === 0) return <StatusPill tone="success">{t("apps.status.ready")}</StatusPill>;
  const reason = t("apps.status.missing", { items: missing.map((gap) => t(`apps.status.gaps.${gap}`)).join(", ") });
  return (
    <span title={reason}>
      <StatusPill tone="warning">{t("apps.status.needsSetup")}</StatusPill>
      <span className="sr-only">. {reason}</span>
    </span>
  );
}

const SHOWN_ACCOUNTS = 2;

function AdAccountList({ accounts }: { accounts: Schemas["App"]["ad_accounts"] }) {
  const { t } = useTranslation("settingsApps");
  if (accounts.length === 0) return <span className="text-foreground-muted">{t("apps.noAdAccount")}</span>;
  const shown = accounts.length > SHOWN_ACCOUNTS ? accounts.slice(0, SHOWN_ACCOUNTS - 1) : accounts;
  const hidden = accounts.slice(shown.length);
  const label = (account: Schemas["AppAdAccount"]): string => {
    const text = t("apps.adAccountLabel", {
      name: account.name,
      id: account.external_id,
      count: account.campaign_count,
    });
    return account.is_tracked ? text : `${text}. ${t("apps.adAccountUntracked")}`;
  };
  return (
    <ul className="flex flex-col">
      {shown.map((account) => (
        <li
          key={account.id}
          className={cn("max-w-[240px] truncate", account.is_tracked ? undefined : "text-foreground-muted")}
          title={label(account)}
        >
          {account.name}
          <span className="tabular-nums text-foreground-muted"> · {account.campaign_count}</span>
          {account.is_tracked ? null : <span className="sr-only">. {t("apps.adAccountUntracked")}</span>}
        </li>
      ))}
      {hidden.length > 0 ? (
        <li className="text-label font-normal text-foreground-muted" title={hidden.map(label).join("\n")}>
          {t("apps.moreAdAccounts", { count: hidden.length })}
          <span className="sr-only">: {hidden.map(label).join("; ")}</span>
        </li>
      ) : null}
    </ul>
  );
}
