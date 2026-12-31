import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { DataTable } from "../../components/DataTable";
import { formatPercent } from "../../components/format";
import { PendingValue } from "../../components/PendingValue";
import { valueLabel } from "../attribute-intel/labels";
import { ATTRIBUTE_ORDER, decimal, formatMultiplier, HOOK_ATTRIBUTE, HOOK_BANDS } from "../attribute-intel/model";

import type { DataTableColumn } from "../../components/DataTable";
import type { WinningAttribute, WinningPattern, WinningValue } from "../attribute-intel/model";

const typicalEntry = (row: WinningAttribute): WinningValue | undefined =>
  row.typical === null ? undefined : row.values.find((value) => value.value === row.typical);

export const orderPatternRows = (pattern: WinningPattern): WinningAttribute[] =>
  [...pattern.attributes].sort((a, b) => ATTRIBUTE_ORDER.indexOf(a.attribute) - ATTRIBUTE_ORDER.indexOf(b.attribute));

const indexText = (raw: string | null): string => {
  const index = decimal(raw);
  return index === null ? "—" : formatMultiplier(index);
};

interface PatternTableProps {
  pattern: WinningPattern;
  selected: string | null;
  onSelect: (attribute: string) => void;
}

export function PatternTable({ pattern, selected, onSelect }: PatternTableProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const { t: ta } = useTranslation("attributeIntel");
  const nameOf = (attribute: string): string => tc(`attributes.names.${attribute}`, { defaultValue: attribute });
  const rows = useMemo(() => orderPatternRows(pattern), [pattern]);

  const columns = useMemo<DataTableColumn<WinningAttribute>[]>(
    () => [
      {
        id: "attribute",
        header: t("pattern.column.attribute"),
        grow: true,
        sticky: true,
        cell: (row) => (
          <span className={row.attribute === selected ? "font-semibold text-primary" : "font-medium"}>
            {tc(`attributes.names.${row.attribute}`, { defaultValue: row.attribute })}
          </span>
        ),
      },
      {
        id: "typical",
        header: t("pattern.column.typical"),
        cell: (row) =>
          row.typical === null ? (
            <span className="text-foreground-muted">{t("pattern.none")}</span>
          ) : (
            <span className="inline-flex h-6 items-center rounded-badge bg-success-soft px-2 text-label font-medium text-success">
              {valueLabel(ta, row.attribute, row.typical)}
            </span>
          ),
      },
      {
        id: "top",
        header: t("pattern.column.top"),
        align: "right",
        cell: (row) => {
          const entry = typicalEntry(row);
          return entry === undefined
            ? ""
            : t("pattern.share", {
                count: entry.top_count,
                total: pattern.top_n,
                percent: formatPercent(entry.top_share, 0).replace("%", ""),
              });
        },
      },
      {
        id: "all",
        header: t("pattern.column.all"),
        align: "right",
        cell: (row) => {
          const entry = typicalEntry(row);
          return entry === undefined ? "" : formatPercent(entry.all_share, 0);
        },
      },
      {
        id: "index",
        header: t("pattern.column.index"),
        align: "right",
        cell: (row) => {
          const entry = typicalEntry(row);
          return entry === undefined ? "" : <span className="font-semibold">{indexText(entry.index)}</span>;
        },
      },
      {
        id: "roas",
        header: t("pattern.column.roas"),
        align: "right",
        cell: (row) => {
          const entry = typicalEntry(row);
          if (entry === undefined) return "";
          return entry.roas.pending || entry.roas.value === null ? (
            <PendingValue value={null} reason={t("performance.pending.cohort")} />
          ) : (
            formatPercent(entry.roas.value, 0)
          );
        },
      },
    ],
    [t, tc, ta, pattern.top_n, selected],
  );

  return (
    <DataTable
      caption={t("pattern.tableCaption")}
      columns={columns}
      rows={rows}
      getRowId={(row) => row.attribute}
      rowLabel={(row) => t("pattern.detail.title", { attribute: nameOf(row.attribute) })}
      onRowClick={(row) => {
        onSelect(row.attribute);
      }}
    />
  );
}

function ShareBar({ label, share, tone }: { label: string; share: number; tone: "top" | "all" }) {
  return (
    <span className="grid grid-cols-[3.5rem_minmax(0,1fr)_2.75rem] items-center gap-2">
      <span className="text-caption text-foreground-muted">{label}</span>
      <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <span
          className={
            tone === "top" ? "block h-full bg-[var(--chart-series-1)]" : "block h-full bg-foreground-subtle/60"
          }
          style={{ width: `${String(Math.min(100, share * 100))}%` }}
        />
      </span>
      <span className="num text-right text-caption">{formatPercent(share, 0)}</span>
    </span>
  );
}

export function ValueDetail({ entry }: { entry: WinningAttribute }) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const { t: ta } = useTranslation("attributeIntel");
  const values =
    entry.attribute === HOOK_ATTRIBUTE
      ? [...entry.values].sort((a, b) => HOOK_BANDS.indexOf(a.value) - HOOK_BANDS.indexOf(b.value))
      : [...entry.values].sort((a, b) => Number(b.top_share) - Number(a.top_share));
  const name = tc(`attributes.names.${entry.attribute}`, { defaultValue: entry.attribute });

  return (
    <ul
      aria-label={t("pattern.detail.caption", { attribute: name })}
      className="grid gap-x-8 @xl:grid-cols-2 [&>li]:border-b [&>li]:border-border [&>li:last-child]:border-b-0 @xl:[&>li:nth-last-child(2):nth-child(odd)]:border-b-0"
    >
      {values.map((value) => (
        <li key={value.value} className="flex flex-col gap-1.5 py-2.5">
          <span className="flex items-baseline justify-between gap-2 text-label">
            <span className="truncate font-medium">
              {valueLabel(ta, entry.attribute, value.value)}
              {value.value === entry.typical ? (
                <span className="ml-2 text-caption font-normal text-success">{t("pattern.detail.typicalMark")}</span>
              ) : null}
            </span>
            <span className="num text-caption text-foreground-muted">
              {`${t("pattern.detail.index")} ${indexText(value.index)}`}
            </span>
          </span>
          <ShareBar label={t("pattern.detail.top")} share={Number(value.top_share)} tone="top" />
          <ShareBar label={t("pattern.detail.all")} share={Number(value.all_share)} tone="all" />
        </li>
      ))}
    </ul>
  );
}
