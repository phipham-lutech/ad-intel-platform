import { Check, ListChecks, ListX, Lock, Minus, Plus, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";

import { usePermissionLabels } from "./permissionLabels";
import { buildMatrix, COMMON_ACTIONS, isOn } from "./permissions";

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

const LOCKED_OFF = "border-border bg-surface-muted text-foreground-muted";
const LEGEND_BOX = "inline-flex size-[18px] items-center justify-center rounded-[5px] border";
const CELL_BOX = "relative inline-flex size-6 shrink-0 items-center justify-center rounded-badge border-[1.5px]";

function SensitiveMark({ className }: { className?: string | undefined }) {
  return <span aria-hidden="true" className={cn("size-1.5 rounded-full bg-warning", className)} />;
}

interface CellProps {
  entry: PermissionEntry;
  state: CellState;
  locked: boolean;
  readOnly: boolean;
  disabled: boolean;
  text?: string | undefined;
  onToggle: (key: string) => void;
}

function Cell({ entry, state, locked, readOnly, disabled, text, onToggle }: CellProps) {
  const { t } = useTranslation("settingsAccess");
  const inert = readOnly || locked;
  const showLock = locked && !readOnly;
  const Icon = showLock && state === "off" ? Lock : CELL_ICONS[state];
  const tip = [
    `${entry.key} · ${t(`matrix.state.${state}`)}`,
    ...(entry.sensitive ? [t("matrix.sensitive")] : []),
    ...(showLock ? [t("matrix.locked")] : []),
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
          "group inline-flex items-center gap-2 rounded-badge align-middle text-table font-normal",
          "disabled:cursor-not-allowed disabled:opacity-50",
          inert ? "cursor-default" : "cursor-pointer",
          showLock && "cursor-not-allowed",
        )}
      >
        <span
          className={cn(
            CELL_BOX,
            state === "off" && !inert && "group-hover:border-primary",
            showLock && state === "off" ? LOCKED_OFF : CELL_STYLES[state],
          )}
        >
          {Icon === null ? null : (
            <Icon aria-hidden="true" strokeWidth={2.25} className={Icon === Lock ? "size-3" : "size-3.5"} />
          )}
          {entry.sensitive ? <SensitiveMark className="absolute -top-1 -right-1 size-2 border border-surface" /> : null}
        </span>
        {text === undefined ? null : (
          <span className={cn("whitespace-nowrap", !isOn(state) && "text-foreground-muted")}>{text}</span>
        )}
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
          "inline-flex size-7 cursor-pointer items-center justify-center rounded-badge text-foreground-muted",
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
  const labels = usePermissionLabels();
  const feature = labels.feature(row.feature);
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

const HEAD = "h-[38px] bg-wash text-label font-semibold whitespace-nowrap text-foreground-muted";
const BODY = "h-11 border-b border-border text-table font-medium whitespace-nowrap";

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
  const labels = usePermissionLabels();
  const model = useMemo(() => buildMatrix(catalog), [catalog]);
  const extraActions = model.actions.filter((action) => !COMMON_ACTIONS.includes(action));
  const showLockLegend = !readOnly && catalog.some((entry) => isLocked(entry.key) && !isOn(stateOf(entry.key)));

  const cellFor = (entry: PermissionEntry, text?: string) => (
    <Cell
      key={entry.key}
      entry={entry}
      state={stateOf(entry.key)}
      locked={isLocked(entry.key)}
      readOnly={readOnly}
      disabled={disabled}
      text={text}
      onToggle={onToggle}
    />
  );

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] border-separate border-spacing-0">
          <caption className="sr-only">{t("matrix.caption")}</caption>
          <thead>
            <tr>
              <th scope="col" className={cn(HEAD, "sticky left-0 z-[1] rounded-l-control pl-3 text-left")}>
                {t("matrix.feature")}
              </th>
              {COMMON_ACTIONS.map((action) => (
                <th key={action} scope="col" className={cn(HEAD, "w-[68px] px-1 text-center")}>
                  {labels.action(action)}
                </th>
              ))}
              <th scope="col" className={cn(HEAD, "px-3 text-left", readOnly && "rounded-r-control")}>
                {t("matrix.extra")}
              </th>
              {readOnly ? null : (
                <th scope="col" className={cn(HEAD, "w-20 rounded-r-control px-1 text-center")}>
                  {t("matrix.row")}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {model.features.map((row) => (
              <tr key={row.feature}>
                <th scope="row" className={cn(BODY, "sticky left-0 z-[1] bg-surface pr-3 pl-3 text-left")}>
                  {labels.feature(row.feature)}
                </th>
                {COMMON_ACTIONS.map((action) => {
                  const entry = row.entries.get(action);
                  return (
                    <td key={action} className={cn(BODY, "px-1 text-center")}>
                      {entry === undefined ? (
                        <Minus aria-hidden="true" className="mx-auto size-3.5 text-border-strong" />
                      ) : (
                        cellFor(entry)
                      )}
                    </td>
                  );
                })}
                <td className={cn(BODY, "px-3")}>
                  <span className="flex flex-wrap items-center gap-x-5 gap-y-1.5 py-2">
                    {extraActions.map((action) => {
                      const entry = row.entries.get(action);
                      return entry === undefined ? null : cellFor(entry, labels.action(action));
                    })}
                  </span>
                </td>
                {readOnly ? null : (
                  <td className={cn(BODY, "px-1 text-center")}>
                    <RowActions
                      row={row}
                      stateOf={stateOf}
                      isLocked={isLocked}
                      disabled={disabled}
                      onSetFeature={onSetFeature}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul
        className={cn(
          "flex flex-wrap items-center gap-x-5 gap-y-1.5",
          "pt-3 text-label font-normal text-foreground-muted",
        )}
      >
        {LEGEND.filter(([state]) => hasOverrides || state === "on" || state === "off").map(([state, label]) => (
          <LegendItem key={state} state={state} label={t(label)} />
        ))}
        {showLockLegend ? (
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn(LEGEND_BOX, LOCKED_OFF)}>
              <Lock className="size-2.5" />
            </span>
            {t("matrix.legendLocked")}
          </li>
        ) : null}
        <li className="inline-flex items-center gap-1.5">
          <SensitiveMark />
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
      <span aria-hidden="true" className={cn(LEGEND_BOX, CELL_STYLES[state])}>
        {Icon === null ? null : <Icon className="size-3" />}
      </span>
      {label}
    </li>
  );
}
