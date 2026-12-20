import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { useToast } from "../../../components/Toast";
import { useCredentials, useLlmKeys } from "../connections/api";
import { errorMessage, formatDateTime, SettingsFrame, tableStatus, useCan } from "../connections/form-kit";

import { useAiPurposeSettings, useSaveAiPurposeSettings } from "./api";
import { changedItems, draftsOf, PURPOSES, serverRouteError, validateRoute } from "./draft";
import {
  BudgetCell,
  EffortCell,
  FallbackCell,
  ModelCell,
  ProviderCell,
  PurposeCell,
  RouteTableContext,
} from "./RouteCells";

import type { DataTableColumn } from "../../../components/DataTable";
import type { Drafts, Purpose, PurposeItem, RouteDraft, RouteErrors } from "./draft";
import type { RouteTableState } from "./RouteCells";

interface PurposeRow {
  purpose: Purpose;
  updatedAt: string | null;
}

type ErrorsByPurpose = Partial<Record<Purpose, RouteErrors>>;

const ROW_PAD = "py-2";

export function AiModelsPage() {
  const { t } = useTranslation("settingsAi");
  const { t: tc } = useTranslation("settingsCommon");
  const { allowed, readOnly } = useCan("connections.manage");
  const { toast } = useToast();
  const query = useAiPurposeSettings();
  const credentials = useCredentials();
  const save = useSaveAiPurposeSettings();
  const base = useMemo(() => (query.data ? draftsOf(query.data) : null), [query.data]);
  const [edits, setEdits] = useState<Drafts | null>(null);
  const [errors, setErrors] = useState<ErrorsByPurpose>({});
  const [submitError, setSubmitError] = useState<unknown>(null);

  const drafts = edits ?? base;
  const pending = base && drafts ? changedItems(base, drafts) : [];
  const llmKeys = useLlmKeys();
  // A provider counts as connected through an active credential or a usable key in the shared pool.
  const connected = useMemo(
    () =>
      new Set<string>([
        ...(credentials.data ?? []).filter((row) => row.status === "active").map((row) => row.provider),
        ...(llmKeys.data ?? [])
          .filter((row) => row.status === "active" || row.status === "cooling")
          .map((row) => row.provider),
      ]),
    [credentials.data, llmKeys.data],
  );

  const rows = useMemo<PurposeRow[]>(
    () =>
      query.data
        ? PURPOSES.map((purpose) => ({
            purpose,
            updatedAt: query.data.items.find((item) => item.purpose === purpose)?.updated_at ?? null,
          }))
        : [],
    [query.data],
  );

  const tableState: RouteTableState = {
    drafts,
    errors,
    models: query.data?.models ?? [],
    disabled: !allowed || save.isPending,
    credentialsKnown: credentials.isSuccess && llmKeys.isSuccess,
    connected,
    update: (purpose: Purpose, next: RouteDraft) => {
      if (drafts === null) return;
      setEdits({ ...drafts, [purpose]: next });
      setErrors((current) => ({ ...current, [purpose]: {} }));
      setSubmitError(null);
    },
  };

  const columns = useMemo<DataTableColumn<PurposeRow>[]>(
    () => [
      {
        id: "purpose",
        className: ROW_PAD,
        header: t("table.columns.purpose"),
        grow: true,
        cell: (row) => <PurposeCell purpose={row.purpose} />,
      },
      {
        id: "provider",
        className: ROW_PAD,
        header: t("table.columns.provider"),
        cell: (row) => <ProviderCell purpose={row.purpose} />,
      },
      {
        id: "model",
        className: ROW_PAD,
        header: t("table.columns.model"),
        cell: (row) => <ModelCell purpose={row.purpose} />,
      },
      {
        id: "effort",
        className: ROW_PAD,
        header: t("table.columns.effort"),
        headerTip: t("table.effortTip"),
        cell: (row) => <EffortCell purpose={row.purpose} />,
      },
      {
        id: "fallback",
        className: ROW_PAD,
        header: t("table.columns.fallback"),
        cell: (row) => <FallbackCell purpose={row.purpose} />,
      },
      {
        id: "budget",
        className: ROW_PAD,
        header: t("table.columns.budget"),
        headerTip: t("table.budgetTip"),
        cell: (row) => <BudgetCell purpose={row.purpose} />,
      },
      {
        id: "updated",
        className: ROW_PAD,
        header: t("table.columns.updated"),
        cell: (row) => (
          <span className="num text-foreground-muted">{formatDateTime(row.updatedAt) ?? t("table.never")}</span>
        ),
      },
    ],
    [t],
  );

  const submit = (): void => {
    if (drafts === null || pending.length === 0) return;
    const found: ErrorsByPurpose = {};
    for (const item of pending) {
      const routeErrors = validateRoute(drafts[item.purpose]);
      if (Object.keys(routeErrors).length > 0) found[item.purpose] = routeErrors;
    }
    setErrors(found);
    setSubmitError(null);
    if (Object.keys(found).length > 0) return;
    const sent: PurposeItem[] = pending;
    save.mutate(
      { items: sent },
      {
        onSuccess: () => {
          setEdits(null);
          toast({ message: t("saved"), kind: "success" });
        },
        onError: (error) => {
          const rejected = serverRouteError(error, sent);
          if (rejected) setErrors({ [rejected.purpose]: { [rejected.field]: "rejected" } });
          setSubmitError(error);
        },
      },
    );
  };

  const reset = (): void => {
    setEdits(null);
    setErrors({});
    setSubmitError(null);
  };

  return (
    <SettingsFrame title={t("title")} readOnlyNote={readOnly}>
      <p className="max-w-3xl text-table text-foreground-muted">{t("intro")}</p>
      <Panel
        title={t("table.title")}
        bodyClassName="p-0"
        actions={
          allowed ? (
            <>
              {pending.length > 0 ? (
                <span className="text-label font-normal text-foreground-muted" aria-live="polite">
                  {t("pending", { count: pending.length })}
                </span>
              ) : null}
              <Button variant="secondary" disabled={pending.length === 0 || save.isPending} onClick={reset}>
                {t("reset")}
              </Button>
              <Button disabled={pending.length === 0} loading={save.isPending} onClick={submit}>
                {t("save")}
              </Button>
            </>
          ) : null
        }
      >
        {submitError ? (
          <div
            role="alert"
            className="border-b border-border bg-destructive-soft px-4 py-2 text-table text-destructive"
          >
            {errorMessage(tc, submitError)}
          </div>
        ) : null}
        <RouteTableContext value={tableState}>
          <DataTable
            caption={t("table.caption")}
            columns={columns}
            rows={rows}
            getRowId={(row) => row.purpose}
            rowLabel={(row) => t(`purposes.${row.purpose}.name`)}
            status={tableStatus(query)}
            onRetry={() => void query.refetch()}
            emptyState={<EmptyState title={t("table.empty")} description={t("table.emptyHint")} />}
          />
        </RouteTableContext>
        <ul className="flex flex-col gap-1 border-t border-border px-4 py-3 text-caption text-foreground-muted">
          <li>{t("notes.apply")}</li>
          <li>{t("notes.fixed")}</li>
          <li>{t("notes.effort")}</li>
          <li>{t("notes.budget")}</li>
        </ul>
      </Panel>
    </SettingsFrame>
  );
}
