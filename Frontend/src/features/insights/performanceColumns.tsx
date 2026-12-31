import { cn } from "../../components/cn";
import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { InfoTip } from "../../components/InfoTip";
import { PendingValue } from "../../components/PendingValue";
import { valueLabel } from "../attribute-intel/labels";
import { metricNumber, ratioToBaseline, toneOf, UNKNOWN_VALUE } from "../attribute-intel/model";

import { TOTAL_VALUE } from "./performanceModel";

import type { DataTableColumn } from "../../components/DataTable";
import type { AttributeFigures, AttributePerformanceRow } from "../attribute-intel/model";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";

const ROAS_COVERAGE_NOTE_BELOW = 0.8;

type Metric = AttributeFigures["roas"];
type Translate = TFunction<"insights">;

interface ColumnContext {
  t: Translate;
  ta: TFunction<"attributeIntel">;
  scopeRoas: number | null;
  cohortAge: string;
  withHookRate: boolean;
}

const metricText = (metric: Metric | null, format: (value: number) => string, reason: string): ReactNode => {
  const value = metricNumber(metric);
  return value === null ? <PendingValue value={null} reason={reason} /> : format(value);
};

const usd2 = (value: number): string => formatUsd(value, 2);
const oneDecimal = (value: number): string => value.toFixed(1);
const ctrText = (value: number): string => formatPercent(value, 2);
const hookRateText = (value: number): string => `${value.toFixed(1)}%`;
const roasText = (value: number): string => formatPercent(value, 0);

function ValueCell({ row, t, ta }: { row: AttributePerformanceRow; t: Translate; ta: ColumnContext["ta"] }) {
  if (row.value === TOTAL_VALUE) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold">
        {t("performance.baseline")}
        <InfoTip label={t("performance.baselineMore")} content={t("performance.baselineTip")} />
      </span>
    );
  }
  const label = valueLabel(ta, row.attribute, row.value);
  if (row.value !== UNKNOWN_VALUE) return <span className="font-medium">{label}</span>;
  return (
    <span className="inline-flex items-center gap-1 text-foreground-muted">
      {label}
      <InfoTip label={t("performance.unknownMore")} content={t("performance.unknownTip")} />
    </span>
  );
}

function SpendCell({ row }: { row: AttributePerformanceRow }) {
  if (row.value === TOTAL_VALUE) return <span className="num">{formatUsd(row.spend_usd)}</span>;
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

function RoasCell({ row, scopeRoas, t }: { row: AttributePerformanceRow; scopeRoas: number | null; t: Translate }) {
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
        {metricText(row.roas, roasText, t("performance.pending.cohort"))}
      </span>
      {roas !== null && coverage !== null && coverage < ROAS_COVERAGE_NOTE_BELOW ? (
        <span className="num text-caption text-foreground-muted">
          {t("performance.coverage", { percent: Math.round(coverage * 100) })}
        </span>
      ) : null}
    </span>
  );
}

export const performanceColumns = ({
  t,
  ta,
  scopeRoas,
  cohortAge,
  withHookRate,
}: ColumnContext): DataTableColumn<AttributePerformanceRow>[] => {
  const number = (
    id: string,
    header: string,
    headerTip: string,
    cell: (row: AttributePerformanceRow) => ReactNode,
  ): DataTableColumn<AttributePerformanceRow> => ({ id, header, headerTip, cell, sortable: true, align: "right" });

  const columns: DataTableColumn<AttributePerformanceRow>[] = [
    {
      id: "value",
      header: t("performance.column.value"),
      grow: true,
      sticky: true,
      cell: (row) => <ValueCell row={row} t={t} ta={ta} />,
    },
    number("creatives", t("performance.column.creatives"), t("performance.columnTip.creatives"), (row) =>
      formatInteger(row.creatives),
    ),
    number("spend", t("performance.column.spend"), t("performance.columnTip.spend"), (row) => <SpendCell row={row} />),
    number(
      "roas",
      t("performance.column.roas", { age: cohortAge }),
      t("performance.columnTip.roas", { age: cohortAge }),
      (row) => <RoasCell row={row} scopeRoas={scopeRoas} t={t} />,
    ),
    number("cpi", t("performance.column.cpi"), t("performance.columnTip.cpi"), (row) =>
      metricText(row.cpi, usd2, t("performance.pending.cohort")),
    ),
    number("ipm", t("performance.column.ipm"), t("performance.columnTip.ipm"), (row) =>
      metricText(row.ipm, oneDecimal, t("performance.pending.cohort")),
    ),
    number("ctr", t("performance.column.ctr"), t("performance.columnTip.ctr"), (row) =>
      metricText(row.ctr, ctrText, t("performance.pending.delivery")),
    ),
  ];
  if (!withHookRate) return columns;
  return [
    ...columns,
    number("hook_rate", t("performance.column.hookRate"), t("performance.columnTip.hookRate"), (row) =>
      metricText(row.hook_rate, hookRateText, t("performance.pending.video")),
    ),
  ];
};
