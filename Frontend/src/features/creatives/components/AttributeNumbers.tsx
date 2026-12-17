import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { formatInteger, formatPercent, formatUsd } from "../../../components/format";
import { PendingValue } from "../../../components/PendingValue";
import { Skeleton } from "../../../components/Skeleton";
import { Tooltip } from "../../../components/Tooltip";
import { formatMultiplier, metricNumber, ratioToBaseline, toneOf } from "../../attribute-intel/model";

import type { AttributePerformanceRow } from "../../attribute-intel/model";

export type NumberColumn = "creatives" | "spend" | "roas" | "vsApp";

export const NUMBER_COLUMNS: readonly NumberColumn[] = ["creatives", "spend", "roas", "vsApp"];

const HIDDEN_BELOW: Record<NumberColumn, string> = {
  creatives: "@max-[36rem]:hidden",
  spend: "@max-[28rem]:hidden",
  roas: "",
  vsApp: "@max-[36rem]:hidden",
};

export const numberColumnClass = (column: NumberColumn): string => HIDDEN_BELOW[column];

const ROAS_COVERAGE_NOTE_BELOW = 0.8;

const TONE_CLASS = {
  good: "text-success",
  bad: "text-destructive",
  flat: "text-foreground-muted",
} as const;

export type NumbersState = "loading" | "error" | "ready" | "idle";

export function TypicalMark() {
  const { t } = useTranslation("creatives");
  return (
    <Tooltip content={t("attributes.typicalTip")}>
      <span tabIndex={0} className="inline-flex items-center text-success">
        <Check aria-hidden="true" className="size-3.5" />
        <span className="sr-only">{t("attributes.typical")}</span>
      </span>
    </Tooltip>
  );
}

interface NumberCellsProps {
  state: NumbersState;
  row: AttributePerformanceRow | undefined;
  appRoas: number | null;
}

const cellClass = (column: NumberColumn): string =>
  cn("h-8 border-b border-border px-3 text-right text-table whitespace-nowrap", numberColumnClass(column));

function RoasCell({ row }: { row: AttributePerformanceRow }) {
  const { t } = useTranslation("creatives");
  const coverage = metricNumber(row.roas_coverage);
  const partial = coverage !== null && coverage < ROAS_COVERAGE_NOTE_BELOW;
  return (
    <span className="flex flex-col items-end leading-tight">
      {row.roas.pending || row.roas.value === null ? (
        <PendingValue value={null} reason={t("attributes.roasPending")} />
      ) : (
        <span className="num">{formatPercent(row.roas.value, 0)}</span>
      )}
      {partial ? (
        <span className="num text-caption text-foreground-muted">
          {t("attributes.roasCoverage", { percent: Math.round(coverage * 100) })}
        </span>
      ) : null}
    </span>
  );
}

function VsAppCell({ row, appRoas }: { row: AttributePerformanceRow; appRoas: number | null }) {
  const { t } = useTranslation("creatives");
  const ratio = ratioToBaseline(metricNumber(row.roas), appRoas);
  if (ratio === null) return <PendingValue value={null} reason={t("attributes.vsAppPending")} />;
  return <span className={cn("num font-medium", TONE_CLASS[toneOf(ratio)])}>{formatMultiplier(ratio)}</span>;
}

export function NumberCells({ state, row, appRoas }: NumberCellsProps) {
  const { t } = useTranslation("creatives");
  if (state === "idle") return NUMBER_COLUMNS.map((column) => <td key={column} className={cellClass(column)} />);
  return NUMBER_COLUMNS.map((column) => {
    let content;
    if (state === "loading") content = <Skeleton className="ml-auto h-3.5 w-12" />;
    else if (state === "error" || row === undefined) {
      content = (
        <PendingValue
          value={null}
          reason={state === "error" ? t("attributes.numbersError") : t("attributes.noNumbers")}
        />
      );
    } else if (column === "creatives") content = <span className="num">{formatInteger(row.creatives)}</span>;
    else if (column === "spend") content = <span className="num">{formatUsd(row.spend_usd)}</span>;
    else if (column === "roas") content = <RoasCell row={row} />;
    else content = <VsAppCell row={row} appRoas={appRoas} />;
    return (
      <td key={column} className={cellClass(column)}>
        {content}
      </td>
    );
  });
}
