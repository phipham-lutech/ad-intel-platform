import { Check, Minus, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";

import { buildMatrix } from "./permissions";

import type { CellState, PermissionEntry } from "./permissions";

interface PermissionMatrixProps {
  catalog: readonly PermissionEntry[];
  stateOf: (key: string) => CellState;
  onToggle: (key: string) => void;
  disabled?: boolean | undefined;
}

const CELL_STYLES: Record<CellState, string> = {
  on: "border-primary bg-primary text-primary-foreground",
  off: "border-border-strong bg-surface text-transparent hover:border-foreground-subtle",
  grant: "border-success bg-success-soft text-success",
  revoke: "border-destructive bg-destructive-soft text-destructive",
};

const labelOf = (action: string): string => action.replaceAll("_", " ");

function Cell({
  entry,
  state,
  disabled,
  onToggle,
}: {
  entry: PermissionEntry;
  state: CellState;
  disabled: boolean;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation("settingsAccess");
  const Icon = state === "revoke" ? X : Check;
  const tip = `${entry.key} · ${t(`matrix.state.${state}`)}${entry.sensitive ? ` · ${t("matrix.sensitive")}` : ""}`;
  return (
    <Tooltip content={tip}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={state === "on" || state === "grant"}
        aria-label={`${entry.key}, ${t(`matrix.state.${state}`)}`}
        data-state={state}
        onClick={() => {
          onToggle(entry.key);
        }}
        className={cn(
          "relative inline-flex size-6 cursor-pointer items-center justify-center rounded-badge border",
          "disabled:cursor-not-allowed disabled:opacity-50",
          CELL_STYLES[state],
        )}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        {entry.sensitive ? (
          <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-warning" />
        ) : null}
      </button>
    </Tooltip>
  );
}

export function PermissionMatrix({ catalog, stateOf, onToggle, disabled = false }: PermissionMatrixProps) {
  const { t } = useTranslation("settingsAccess");
  const model = useMemo(() => buildMatrix(catalog), [catalog]);
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0">
          <caption className="sr-only">{t("matrix.caption")}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className={cn(
                  "sticky left-0 z-[1] h-9 border-b border-border",
                  "bg-surface-muted px-2.5 text-left text-label whitespace-nowrap text-foreground-muted",
                )}
              >
                {t("matrix.feature")}
              </th>
              {model.actions.map((action) => (
                <th
                  key={action}
                  scope="col"
                  className={cn(
                    "h-10 border-b border-border bg-surface-muted px-1",
                    "text-center align-middle text-caption leading-3.5 font-medium text-foreground-muted",
                  )}
                >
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
                  {row.feature}
                </th>
                {model.actions.map((action) => {
                  const entry = row.entries.get(action);
                  return (
                    <td key={action} className="h-10 border-b border-border px-1 text-center">
                      {entry === undefined ? (
                        <Minus aria-hidden="true" className="mx-auto size-3.5 text-border-strong" />
                      ) : (
                        <Cell entry={entry} state={stateOf(entry.key)} disabled={disabled} onToggle={onToggle} />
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
        <LegendItem className="border-primary bg-primary" label={t("matrix.legendRole")} />
        <LegendItem className="border-success bg-success-soft" label={t("matrix.legendGrant")} />
        <LegendItem className="border-destructive bg-destructive-soft" label={t("matrix.legendRevoke")} />
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
          {t("matrix.sensitive")}
        </li>
      </ul>
    </div>
  );
}

function LegendItem({ className, label }: { className: string; label: string }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn("size-3 rounded-badge border", className)} />
      {label}
    </li>
  );
}
