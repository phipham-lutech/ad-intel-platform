import { Check, ListChecks, ListX, Minus, Plus, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";

import { buildMatrix, isOn } from "./permissions";

import type { CellState, MatrixFeature, PermissionEntry } from "./permissions";
import type { LucideIcon } from "lucide-react";

interface PermissionMatrixProps {
  catalog: readonly PermissionEntry[];
  stateOf: (key: string) => CellState;
  onToggle: (key: string) => void;
  onSetFeature: (keys: readonly string[], on: boolean) => void;
  isLocked?: ((key: string) => boolean) | undefined;
  readOnly?: boolean | undefined;
  disabled?: boolean | undefined;
  hasOverrides?: boolean | undefined;
}

const CELL_STYLES: Record<CellState, string> = {
  on: "border-primary bg-primary text-primary-foreground",
  off: "border-border-strong bg-surface text-transparent",
  grant: "border-success bg-success-soft text-success",
  revoke: "border-destructive bg-destructive-soft text-destructive",
};

const CELL_ICONS: Record<CellState, LucideIcon | null> = { on: Check, off: null, grant: Plus, revoke: X };
const LEGEND = [
  ["on", "matrix.legendRole"],
  ["grant", "matrix.legendGrant"],
  ["revoke", "matrix.legendRevoke"],
  ["off", "matrix.legendOff"],
] as const;

const labelOf = (name: string): string => name.replaceAll("_", " ");

interface CellProps {
  entry: PermissionEntry;
  state: CellState;
  locked: boolean;
  readOnly: boolean;
  disabled: boolean;
  onToggle: (key: string) => void;
}

function Cell({ entry, state, locked, readOnly, disabled, onToggle }: CellProps) {
  const { t } = useTranslation("settingsAccess");
  const Icon = CELL_ICONS[state];
  const inert = readOnly || locked;
  const tip = [
    `${entry.key} · ${t(`matrix.state.${state}`)}`,
    ...(entry.sensitive ? [t("matrix.sensitive")] : []),
    ...(locked && !readOnly ? [t("matrix.locked")] : []),
  ].join(" · ");
  return (
    <Tooltip content={tip}>
      <button
        type="button"
        disabled={disabled}
        aria-disabled={inert || undefined}
        aria-pressed={isOn(state)}
        aria-label={`${entry.key}, ${t(`matrix.state.${state}`)}`}
        data-state={state}
        onClick={() => {
          if (!inert) onToggle(entry.key);
        }}
        className={cn(
          "relative inline-flex size-6 items-center justify-center rounded-badge border align-middle",
          "disabled:cursor-not-allowed disabled:opacity-50",
          inert ? "cursor-default" : "cursor-pointer",
          locked && !readOnly && "cursor-not-allowed opacity-50",
          state === "off" && !inert && "hover:border-foreground-subtle",
          CELL_STYLES[state],
        )}
      >
        {Icon === null ? null : <Icon aria-hidden="true" className="size-3.5" />}
        {entry.sensitive ? (
          <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-warning" />
        ) : null}
      </button>
    </Tooltip>
  );
}

function RowButton({
  label,
  icon: Icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "inline-flex size-6 cursor-pointer items-center justify-center rounded-badge text-foreground-muted",
          "hover:bg-surface-muted hover:text-foreground",
          "disabled:cursor-not-allowed disabled:bg-transparent disabled:opacity-40",
        )}
      >
        <Icon aria-hidden="true" className="size-4" />
      </button>
    </Tooltip>
  );
}

function RowActions({
  row,
  stateOf,
  isLocked,
  disabled,
  onSetFeature,
}: Pick<PermissionMatrixProps, "stateOf" | "onSetFeature"> & {
  row: MatrixFeature;
  isLocked: (key: string) => boolean;
  disabled: boolean;
}) {
  const { t } = useTranslation("settingsAccess");
  const keys = [...row.entries.values()].map((entry) => entry.key).filter((key) => !isLocked(key));
  const feature = labelOf(row.feature);
  return (
    <span className="inline-flex gap-0.5 align-middle">
      <RowButton
        label={t("matrix.selectAll", { feature })}
        icon={ListChecks}
        disabled={disabled || keys.every((key) => isOn(stateOf(key)))}
        onClick={() => {
          onSetFeature(keys, true);
        }}
      />
      <RowButton
        label={t("matrix.deselectAll", { feature })}
        icon={ListX}
        disabled={disabled || !keys.some((key) => isOn(stateOf(key)))}
        onClick={() => {
          onSetFeature(keys, false);
        }}
      />
    </span>
  );
}

const neverLocked = (): boolean => false;

export function PermissionMatrix({
  catalog,
  stateOf,
  onToggle,
  onSetFeature,
  isLocked = neverLocked,
  readOnly = false,
  disabled = false,
  hasOverrides = true,
}: PermissionMatrixProps) {
  const { t } = useTranslation("settingsAccess");
  const model = useMemo(() => buildMatrix(catalog), [catalog]);
  const headStyles = "h-10 border-b border-border bg-surface-muted text-foreground-muted";
  const actionHeadStyles = cn(headStyles, "px-1 text-center align-middle text-caption leading-3.5 font-medium");
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0">
          <caption className="sr-only">{t("matrix.caption")}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className={cn(headStyles, "sticky left-0 z-[1] px-2.5 text-left text-label whitespace-nowrap")}
              >
                {t("matrix.feature")}
              </th>
              {readOnly ? null : (
                <th scope="col" className={cn(actionHeadStyles, "whitespace-nowrap")}>
                  {t("matrix.row")}
                </th>
              )}
              {model.actions.map((action) => (
                <th key={action} scope="col" className={actionHeadStyles}>
                  <span className="mx-auto block max-w-24">{labelOf(action)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.features.map((row) => (
              <tr key={row.feature}>
                <th
                  scope="row"
                  className={cn(
                    "sticky left-0 z-[1] h-10 border-b border-border",
                    "bg-surface px-2.5 text-left text-table font-medium whitespace-nowrap",
                  )}
                >
                  {labelOf(row.feature)}
                </th>
                {readOnly ? null : (
                  <td className="h-10 border-b border-border px-1 text-center">
                    <RowActions
                      row={row}
                      stateOf={stateOf}
                      isLocked={isLocked}
                      disabled={disabled}
                      onSetFeature={onSetFeature}
                    />
                  </td>
                )}
                {model.actions.map((action) => {
                  const entry = row.entries.get(action);
                  return (
                    <td key={action} className="h-10 border-b border-border px-1 text-center">
                      {entry === undefined ? (
                        <Minus aria-hidden="true" className="mx-auto size-3.5 text-border-strong" />
                      ) : (
                        <Cell
                          entry={entry}
                          state={stateOf(entry.key)}
                          locked={isLocked(entry.key)}
                          readOnly={readOnly}
                          disabled={disabled}
                          onToggle={onToggle}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul
        className={cn(
          "flex flex-wrap items-center gap-x-4 gap-y-1",
          "px-1 pt-3 text-label font-normal text-foreground-muted",
        )}
      >
        {LEGEND.filter(([state]) => hasOverrides || state === "on" || state === "off").map(([state, label]) => (
          <LegendItem key={state} state={state} label={t(label)} />
        ))}
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
          {t("matrix.sensitive")}
        </li>
      </ul>
    </div>
  );
}

function LegendItem({ state, label }: { state: CellState; label: string }) {
  const Icon = CELL_ICONS[state];
  return (
    <li className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn("inline-flex size-4 items-center justify-center rounded-badge border", CELL_STYLES[state])}
      >
        {Icon === null ? null : <Icon className="size-3" />}
      </span>
      {label}
    </li>
  );
}
