import { useNavigate } from "@tanstack/react-router";
import { Info } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { filterWindow, filtersToSearch } from "../../components/filters";
import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { Panel } from "../../components/Panel";
import { PendingValue } from "../../components/PendingValue";
import { useAttributePerformance } from "../attribute-intel/api";
import { valueLabel } from "../attribute-intel/labels";
import {
  ATTRIBUTE_ORDER,
  HOOK_ATTRIBUTE,
  metricNumber,
  ratioToBaseline,
  rowsOfAttribute,
  toneOf,
  totalRoas,
  UNKNOWN_VALUE,
} from "../attribute-intel/model";

import {
  arrangeRows,
  DEFAULT_ATTRIBUTE,
  defaultSortFor,
  UNKNOWN_HEAVY_SHARE,
  unknownShareOf,
} from "./performanceModel";
import { Segmented } from "./Segmented";

import type { DataTableColumn, DataTableSort } from "../../components/DataTable";
import type { FilterState } from "../../components/filters";
import type { AttributeFigures, AttributePerformanceRow } from "../attribute-intel/model";
import type { ReactNode } from "react";

const ROAS_COVERAGE_NOTE_BELOW = 0.8;

type Metric = AttributeFigures["roas"];

const metricText = (metric: Metric | null, format: (value: number) => string, reason: string): ReactNode => {
  const value = metricNumber(metric);
  return value === null ? <PendingValue value={null} reason={reason} /> : format(value);
};

const usd2 = (value: number): string => formatUsd(value, 2);
const oneDecimal = (value: number): string => value.toFixed(1);
const ctrText = (value: number): string => formatPercent(value, 2);
const hookRateText = (value: number): string => `${value.toFixed(1)}%`;
const roasText = (value: number): string => formatPercent(value, 0);

function SpendCell({ row }: { row: AttributePerformanceRow }) {
  const share = Number(row.spend_share ?? 0);
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="num">{formatUsd(row.spend_usd)}</span>
      <span aria-hidden="true" className="block h-1 w-16 overflow-hidden rounded-full bg-surface-muted">
        <span className="block h-full bg-[var(--chart-series-1)]" style={{ width: `${String(share * 100)}%` }} />
      </span>
    </span>
  );
}

function RoasCell({ row, scopeRoas }: { row: AttributePerformanceRow; scopeRoas: number | null }) {
  const { t } = useTranslation("insights");
  const roas = metricNumber(row.roas);
  const coverage = metricNumber(row.roas_coverage);
  const tone = toneOf(ratioToBaseline(roas, scopeRoas));
  return (
    <span className="flex flex-col items-end leading-tight">
      <span className="inline-flex items-center gap-1.5">
        {tone === "flat" ? null : (
          <span
            role="img"
            aria-label={t(tone === "good" ? "performance.roasAbove" : "performance.roasBelow")}
            className={cn("size-1.5 rounded-full", tone === "good" ? "bg-success" : "bg-destructive")}
          />
        )}
        {metricText(row.roas, roasText, t("performance.roasPending"))}
      </span>
      {coverage !== null && coverage < ROAS_COVERAGE_NOTE_BELOW ? (
        <span className="num text-caption text-foreground-muted">
          {t("performance.coverage", { percent: Math.round(coverage * 100) })}
        </span>
      ) : null}
    </span>
  );
}

function ScopeSummary({ total }: { total: AttributeFigures }) {
  const { t } = useTranslation("insights");
  const roas = metricNumber(total.roas);
  const coverage = metricNumber(total.roas_coverage);
  const common = { creatives: formatInteger(total.creatives), spend: formatUsd(total.spend_usd) };
  return (
    <p className="num !text-left text-label font-normal text-foreground-muted">
      {roas === null
        ? t("performance.scopeSummaryPending", common)
        : t("performance.scopeSummary", {
            ...common,
            roas: roasText(roas),
            coverage: Math.round((coverage ?? 0) * 100),
          })}
    </p>
  );
}

export function AttributePerformanceTab({ filters }: { filters: FilterState }) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const { t: ta } = useTranslation("attributeIntel");
  const navigate = useNavigate();
  const [attribute, setAttribute] = useState(DEFAULT_ATTRIBUTE);
  const [sort, setSort] = useState<DataTableSort | null>(defaultSortFor(DEFAULT_ATTRIBUTE));

  const platform = filters.platform === "all" ? null : filters.platform;
  const performance = useAttributePerformance({
    window: filterWindow(filters),
    appId: filters.app === "all" ? null : filters.app,
    os: filters.os === "all" ? null : filters.os,
    platform,
  });
  const data = performance.data;
  const scopeRoas = totalRoas(data);
  const attributeName = (name: string): string => tc(`attributes.names.${name}`, { defaultValue: name });

  const rows = useMemo(
    () => arrangeRows(attribute, rowsOfAttribute(data?.items ?? [], attribute), sort),
    [attribute, data, sort],
  );
  const unknownShare = unknownShareOf(rows);

  const columns = useMemo<DataTableColumn<AttributePerformanceRow>[]>(() => {
    const all: DataTableColumn<AttributePerformanceRow>[] = [
      {
        id: "value",
        header: t("performance.column.value"),
        grow: true,
        sticky: true,
        cell: (row) =>
          row.value === UNKNOWN_VALUE ? (
            <span className="inline-flex items-center gap-1 text-foreground-muted" title={t("performance.unknownTip")}>
              {valueLabel(ta, attribute, row.value)}
              <Info aria-hidden="true" className="size-3.5" />
            </span>
          ) : (
            <span className="font-medium">{valueLabel(ta, attribute, row.value)}</span>
          ),
      },
      {
        id: "creatives",
        header: t("performance.column.creatives"),
        sortable: true,
        align: "right",
        cell: (row) => formatInteger(row.creatives),
      },
      {
        id: "spend",
        header: t("performance.column.spend"),
        sortable: true,
        align: "right",
        cell: (row) => <SpendCell row={row} />,
      },
      {
        id: "roas",
        header: t("performance.column.roas"),
        sortable: true,
        align: "right",
        cell: (row) => <RoasCell row={row} scopeRoas={scopeRoas} />,
      },
      {
        id: "cpi",
        header: t("performance.column.cpi"),
        sortable: true,
        align: "right",
        cell: (row) => metricText(row.cpi, usd2, t("performance.roasPending")),
      },
      {
        id: "ipm",
        header: t("performance.column.ipm"),
        sortable: true,
        align: "right",
        cell: (row) => metricText(row.ipm, oneDecimal, t("performance.roasPending")),
      },
      {
        id: "ctr",
        header: t("performance.column.ctr"),
        sortable: true,
        align: "right",
        cell: (row) => metricText(row.ctr, ctrText, t("performance.roasPending")),
      },
      {
        id: "hook_rate",
        header: t("performance.column.hookRate"),
        sortable: true,
        align: "right",
        cell: (row) => metricText(row.hook_rate, hookRateText, t("performance.roasPending")),
      },
    ];
    return platform === null ? all.filter((column) => column.id !== "hook_rate") : all;
  }, [t, ta, attribute, scopeRoas, platform]);

  let status: "ready" | "loading" | "error" = "ready";
  if (performance.isError) status = "error";
  else if (performance.isPending) status = "loading";

  const chooseAttribute = (next: string): void => {
    setAttribute(next);
    setSort(defaultSortFor(next));
  };

  const openCreatives = (row: AttributePerformanceRow): void => {
    void navigate({
      to: "/creatives",
      search: { ...filtersToSearch(filters), attribute, attribute_value: row.value },
    });
  };

  return (
    <Panel id="attribute-performance" title={t("performance.title")} bodyClassName="p-0 @container">
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-label font-normal text-foreground-muted">{t("performance.description")}</p>
          {data === undefined ? null : <ScopeSummary total={data.total} />}
        </div>
        <Segmented
          label={t("performance.attributePicker")}
          options={ATTRIBUTE_ORDER.map((value) => ({ value, label: attributeName(value) }))}
          value={attribute}
          onChange={chooseAttribute}
        />
      </div>
      {status === "ready" && unknownShare > UNKNOWN_HEAVY_SHARE ? (
        <div role="status" className="flex gap-2 border-b border-border bg-primary-soft px-4 py-2.5 text-label">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium text-foreground">
              {t("performance.unknownHeavy", { attribute: attributeName(attribute) })}
            </span>
            <span className="font-normal text-foreground-muted">
              {t("performance.unknownHeavyHint", { percent: Math.round(unknownShare * 100) })}
            </span>
          </span>
        </div>
      ) : null}
      <DataTable
        caption={t("performance.tableCaption", { attribute: attributeName(attribute) })}
        columns={columns}
        rows={rows}
        getRowId={(row) => `${row.attribute}:${row.value}`}
        rowLabel={(row) =>
          t("performance.openRow", { attribute: attributeName(attribute), value: valueLabel(ta, attribute, row.value) })
        }
        status={status}
        skeletonRows={6}
        sort={sort}
        onSortChange={(next) => {
          setSort(next ?? defaultSortFor(attribute));
        }}
        onRowClick={openCreatives}
        isRowClickable={(row) => row.value !== UNKNOWN_VALUE && attribute !== HOOK_ATTRIBUTE}
        onRetry={() => {
          void performance.refetch();
        }}
        emptyState={<EmptyState title={t("performance.empty")} description={t("performance.emptyHint")} />}
      />
    </Panel>
  );
}
