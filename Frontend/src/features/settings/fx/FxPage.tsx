import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { formatRangeCaption, resolveRange } from "../../../components/filters";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { formatDay, SettingsFrame, StatusPill, tableStatus, useCan, useStepUp } from "../connections/form-kit";

import { useFxRates } from "./api";
import { OverrideDialog } from "./OverrideDialog";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { OverrideDraft } from "./OverrideDialog";

const RANGES = ["7d", "30d", "90d"] as const;
type FxRange = (typeof RANGES)[number];

const isRange = (value: string): value is FxRange => RANGES.some((item) => item === value);

const KNOWN_PROVIDERS = new Set(["vietcombank", "open_er_api", "manual"]);

const formatRate = (rate: string): string => {
  const value = Number(rate);
  return Number.isFinite(value)
    ? new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value)
    : rate;
};

export function FxPage() {
  const { t } = useTranslation("settingsFx");
  const { allowed, readOnly } = useCan("fx.override");
  const stepUp = useStepUp();
  const [range, setRange] = useState<FxRange>("30d");
  const [currency, setCurrency] = useState("all");
  const window = useMemo(() => resolveRange(range), [range]);
  const query = useFxRates({ ...window, sourceCurrency: currency });
  const [draft, setDraft] = useState<OverrideDraft | null>(null);

  const rows = useMemo(
    () => [...(query.data ?? [])].sort((left, right) => right.rate_date.localeCompare(left.rate_date)),
    [query.data],
  );
  const currencies = useMemo(
    () => Array.from(new Set((query.data ?? []).map((row) => row.source_currency))).sort(),
    [query.data],
  );

  const openDraft = (row: Schemas["FxRate"] | null): void => {
    setDraft({
      date: row?.rate_date ?? "",
      source: row?.source_currency ?? "USD",
      target: row?.target_currency ?? "VND",
      rate: row?.rate ?? "",
    });
  };

  const columns = useMemo<DataTableColumn<Schemas["FxRate"]>[]>(
    () => [
      { id: "date", header: t("table.columns.date"), cell: (row) => formatDay(row.rate_date) },
      {
        id: "pair",
        header: t("table.columns.pair"),
        cell: (row) => `${row.source_currency}/${row.target_currency}`,
      },
      { id: "rate", header: t("table.columns.rate"), align: "right", cell: (row) => formatRate(row.rate) },
      {
        id: "provider",
        header: t("table.columns.provider"),
        cell: (row) => (KNOWN_PROVIDERS.has(row.provider) ? t(`table.providers.${row.provider}`) : row.provider),
      },
      {
        id: "state",
        header: t("table.columns.state"),
        cell: (row) => {
          if (row.is_override) return <StatusPill tone="info">{t("table.state.override")}</StatusPill>;
          if (row.provisional) return <StatusPill tone="warning">{t("table.state.provisional")}</StatusPill>;
          return <StatusPill tone="success">{t("table.state.official")}</StatusPill>;
        },
      },
      ...(allowed
        ? [
            {
              id: "actions",
              header: t("table.columns.actions"),
              align: "right" as const,
              cell: (row: Schemas["FxRate"]) => (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("table.overrideFor", {
                    pair: `${row.source_currency}/${row.target_currency}`,
                    date: formatDay(row.rate_date),
                  })}
                  onClick={() => {
                    openDraft(row);
                  }}
                >
                  {t("table.override")}
                </Button>
              ),
            },
          ]
        : []),
    ],
    [t, allowed],
  );

  return (
    <SettingsFrame section="fx" readOnlyNote={readOnly}>
      <Panel
        title={t("table.title")}
        headingLevel={3}
        actions={
          <>
            <span className="num !text-left text-label font-normal text-foreground-muted">
              {formatRangeCaption(window)}
            </span>
            <SelectField
              label={t("filters.range")}
              value={range}
              options={RANGES.map((value) => ({ value, label: t(`filters.ranges.${value}`) }))}
              onChange={(value) => {
                if (isRange(value)) setRange(value);
              }}
            />
            <SelectField
              label={t("filters.currency")}
              value={currency}
              options={[
                { value: "all", label: t("filters.allCurrencies") },
                ...currencies.map((value) => ({ value, label: value })),
              ]}
              onChange={setCurrency}
            />
            {allowed ? (
              <Button
                onClick={() => {
                  openDraft(null);
                }}
              >
                <Plus aria-hidden="true" className="size-4" />
                {t("table.add")}
              </Button>
            ) : null}
          </>
        }
      >
        <DataTable
          caption={t("table.caption")}
          columns={columns}
          rows={rows}
          getRowId={(row) => `${row.rate_date}-${row.source_currency}-${row.target_currency}`}
          rowLabel={(row) => formatDay(row.rate_date)}
          status={tableStatus(query)}
          onRetry={() => void query.refetch()}
          emptyState={<EmptyState title={t("table.empty")} description={t("table.emptyHint")} />}
        />
      </Panel>
      {draft ? (
        <OverrideDialog
          key={`${draft.date}-${draft.source}-${draft.target}`}
          draft={draft}
          stepUp={stepUp}
          onClose={() => {
            setDraft(null);
          }}
        />
      ) : null}
      {stepUp.dialog}
    </SettingsFrame>
  );
}
