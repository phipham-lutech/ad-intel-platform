import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { ConfirmDialog } from "../../../components/Dialog";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { useToast } from "../../../components/Toast";
import { useAllApps } from "../apps/api";
import {
  formatDateTime,
  isCancelled,
  SettingsFrame,
  StatusPill,
  tableStatus,
  useCan,
  useStepUp,
} from "../connections/form-kit";

import { useActivateFormula, useFormulaVersions } from "./api";
import { FormulaDrawer } from "./FormulaDrawer";
import { DEFAULT_FORMULA_VALUES, valuesFromVersion } from "./formulaForm";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { StatusTone } from "../connections/form-kit";

const STATUS_TONE: Record<Schemas["FormulaVersionStatus"], StatusTone> = {
  draft: "info",
  active: "success",
  retired: "neutral",
};

interface DrawerState {
  base: Schemas["FormulaVersion"] | null;
}

export function FormulaPage() {
  const { t } = useTranslation("settingsFormula");
  const { t: tc } = useTranslation("settingsCommon");
  const { toast } = useToast();
  const { allowed, readOnly } = useCan("formulas.manage");
  const stepUp = useStepUp();
  const versions = useFormulaVersions();
  const apps = useAllApps();
  const activate = useActivateFormula(stepUp);
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [toActivate, setToActivate] = useState<Schemas["FormulaVersion"] | null>(null);

  const appName = useMemo(() => {
    const byId = new Map((apps.data ?? []).map((app) => [app.id, app.name]));
    return (id: string): string => byId.get(id) ?? id;
  }, [apps.data]);

  const scopeLabel = useMemo(
    () =>
      (row: Schemas["FormulaVersion"]): string => {
        if (row.app_id === null && row.os === null) return t("versions.scopeAll");
        if (row.app_id === null && row.os !== null) return t("versions.scopeDefault", { os: tc(`os.${row.os}`) });
        return t("versions.scope", {
          app: row.app_id === null ? t("form.allApps") : appName(row.app_id),
          os: row.os === null ? t("form.allOs") : tc(`os.${row.os}`),
        });
      },
    [t, tc, appName],
  );

  const rows = useMemo(
    () =>
      [...(versions.data ?? [])].sort((left, right) => {
        const order = { active: 0, draft: 1, retired: 2 } as const;
        return order[left.status] - order[right.status];
      }),
    [versions.data],
  );

  const columns = useMemo<DataTableColumn<Schemas["FormulaVersion"]>[]>(
    () => [
      {
        id: "scope",
        header: t("versions.columns.scope"),
        grow: true,
        cell: (row) => (
          <span className="flex min-w-0 flex-col items-start gap-0.5 py-2">
            <span title={scopeLabel(row)} className="max-w-full truncate font-semibold">
              {scopeLabel(row)}
            </span>
            {row.created_by === null ? (
              <span className="text-label font-normal text-foreground-muted">{t("versions.systemPreset")}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: "status",
        header: t("versions.columns.status"),
        cell: (row) => (
          <span className="flex flex-col items-start gap-1 py-2">
            <StatusPill tone={STATUS_TONE[row.status]}>{t(`versions.status.${row.status}`)}</StatusPill>
            <span className="text-label font-normal text-foreground-muted">
              {formatDateTime(row.activated_at) ?? t("versions.notActivated")}
            </span>
          </span>
        ),
      },
      {
        id: "weights",
        header: t("versions.columns.weights"),
        cell: (row) => {
          const entries = Object.entries(row.weights).map(([key, value]) => `${key} ${value}`);
          return (
            <span className="flex flex-col text-label font-normal tabular-nums">
              <span>{entries.slice(0, 3).join(" · ")}</span>
              <span>{entries.slice(3).join(" · ")}</span>
            </span>
          );
        },
      },
      {
        id: "gates",
        header: t("versions.columns.gates"),
        cell: (row) => (
          <span className="block w-28 whitespace-normal tabular-nums">
            {t("versions.gatesSummary", {
              days: row.thresholds.winner_min_days_android,
              spend: row.thresholds.winner_min_spend_usd,
              installs: row.thresholds.winner_min_installs,
            })}
          </span>
        ),
      },
      ...(allowed
        ? [
            {
              id: "actions",
              header: t("versions.columns.actions"),
              align: "right" as const,
              cell: (row: Schemas["FormulaVersion"]) => (
                <span className="inline-flex gap-1">
                  {row.status === "draft" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t("versions.activateFor", { scope: scopeLabel(row) })}
                      onClick={() => {
                        setToActivate(row);
                      }}
                    >
                      {t("versions.activate")}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("versions.duplicateFor", { scope: scopeLabel(row) })}
                    onClick={() => {
                      setDrawer({ base: row });
                    }}
                  >
                    {t("versions.duplicate")}
                  </Button>
                </span>
              ),
            },
          ]
        : []),
    ],
    [t, allowed, scopeLabel],
  );

  const confirmActivate = (): void => {
    if (toActivate === null) return;
    activate.mutate(toActivate.id, {
      onSuccess: () => {
        toast({ message: t("activate.done"), kind: "success" });
        setToActivate(null);
      },
      onError: (error) => {
        if (isCancelled(error)) return;
        setToActivate(null);
        toast({ message: tc("errors.generic"), kind: "error" });
      },
    });
  };

  return (
    <SettingsFrame section="formula" readOnlyNote={readOnly}>
      <Panel
        title={t("versions.title")}
        headingLevel={3}
        actions={
          allowed ? (
            <Button
              onClick={() => {
                setDrawer({ base: null });
              }}
            >
              <Plus aria-hidden="true" className="size-4" />
              {t("versions.add")}
            </Button>
          ) : null
        }
      >
        <DataTable
          caption={t("versions.caption")}
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          rowLabel={(row) => scopeLabel(row)}
          status={tableStatus(versions)}
          onRetry={() => void versions.refetch()}
          emptyState={<EmptyState title={t("versions.empty")} description={t("versions.emptyHint")} />}
        />
        <p className="pt-3 text-label font-normal text-foreground-muted">{t("versions.immutable")}</p>
      </Panel>
      {drawer ? (
        <FormulaDrawer
          initial={drawer.base ? valuesFromVersion(drawer.base) : DEFAULT_FORMULA_VALUES}
          initialScope={{ appId: drawer.base?.app_id ?? null, os: drawer.base?.os ?? null }}
          stepUp={stepUp}
          onClose={() => {
            setDrawer(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={toActivate !== null}
        onOpenChange={(open) => {
          if (!open) setToActivate(null);
        }}
        title={t("activate.title")}
        description={toActivate ? t("activate.description", { scope: scopeLabel(toActivate) }) : undefined}
        confirmLabel={t("activate.confirm")}
        loading={activate.isPending}
        onConfirm={confirmActivate}
      />
      {stepUp.dialog}
    </SettingsFrame>
  );
}
