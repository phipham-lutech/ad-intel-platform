import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../../app/api";
import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";
import { useToast } from "../../../components/Toast";
import { Tooltip } from "../../../components/Tooltip";
import { useEvenColumns } from "../../../components/useEvenColumns";
import { useAttributePerformance, useWinningPattern } from "../../attribute-intel/api";
import { findRow, performanceValueOf, totalRoas, typicalValueOf } from "../../attribute-intel/model";
import { useUpdateAttributes } from "../api";
import {
  ATTRIBUTE_SUGGESTIONS,
  buildAttributeRows,
  buildAttributeUpdate,
  canConfirm,
  isClearedValue,
  isKnownAttribute,
  isThumbnailGuess,
  isTrusted,
  validateAttributeValue,
} from "../attributes";
import { formatDayRange } from "../display";
import { errorTitle } from "../errors";

import { AttributeBasisTag } from "./AttributeBasis";
import { NumberCells, NUMBER_COLUMNS, numberColumnClass, TypicalMark } from "./AttributeNumbers";

import type { Schemas } from "../../../api/client";
import type { DateWindow } from "../../../components/filters";
import type { DetailScope } from "../../attribute-intel/model";
import type { AttributeRow } from "../attributes";
import type { NumbersState } from "./AttributeNumbers";

interface AttributePanelProps {
  creativeId: string;
  attributes: readonly Schemas["CreativeDetailAttribute"][];
  canEdit: boolean;
  scope: DetailScope | null;
  window: DateWindow;
}

const SOURCE_STYLES: Record<Schemas["AttributeSource"], string> = {
  manual: "bg-primary-soft text-primary-soft-fg",
  enrichment: "bg-neutral-badge text-neutral-badge-fg",
  naming: "bg-neutral-badge text-neutral-badge-fg",
  ai: "bg-warning-soft text-warning",
};

const confirmClass = "inline-flex cursor-pointer items-center gap-1 text-caption text-foreground-muted";

const headerClass = cn(
  "h-8 border-b border-border bg-surface-muted px-3 text-left text-label whitespace-nowrap",
  "text-foreground-muted",
);

function SourceBadge({ source }: { source: Schemas["AttributeSource"] }) {
  const { t } = useTranslation("creatives");
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-badge px-1.5 text-caption font-medium",
        SOURCE_STYLES[source],
      )}
    >
      {t(`source.${source}`)}
    </span>
  );
}

function LowConfidenceDot({ attribute }: { attribute: Schemas["AttributeValue"] }) {
  const { t } = useTranslation("creatives");
  if (isTrusted(attribute)) return null;
  return (
    <Tooltip content={t("attributes.lowConfidence", { value: Number(attribute.confidence).toFixed(2) })}>
      <span tabIndex={0} className="inline-flex items-center">
        <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
        <span className="sr-only">{t("attributes.lowConfidenceLabel")}</span>
      </span>
    </Tooltip>
  );
}

export function AttributePanel({ creativeId, attributes, canEdit, scope, window }: AttributePanelProps) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
  const { t: tm } = useTranslation("common");
  const { toast } = useToast();
  const update = useUpdateAttributes(creativeId);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const rows = buildAttributeRows(attributes);
  const filled = rows.filter((row) => row.current !== null).length;
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  useEvenColumns({ enabled: true, scroller, table, growIndex: 0 });

  const apps = useApps();
  const performance = useAttributePerformance({ window, appId: scope?.appId, os: scope?.os }, scope !== null);
  const pattern = useWinningPattern(scope?.appId ?? null, { window });
  const appRoas = totalRoas(performance.data);
  let numbers: NumbersState = "ready";
  if (scope === null) numbers = "idle";
  else if (performance.isError) numbers = "error";
  else if (performance.data === undefined) numbers = "loading";
  const items = performance.data?.items ?? [];
  const typicalOf = (name: string, value: string): boolean => {
    const typical = typicalValueOf(pattern.data, name);
    return typical !== null && typical === performanceValueOf(name, value);
  };
  const appName =
    scope === null
      ? ""
      : (scope.appName ?? apps.data?.find((app) => app.id === scope.appId)?.name ?? t("attributes.scopeApp"));

  const issues = new Map<string, string>();
  for (const row of rows) {
    const issue = validateAttributeValue(row.name, drafts[row.name] ?? "");
    if (issue !== null) issues.set(row.name, issue);
  }
  const changes = buildAttributeUpdate(rows, drafts, confirmed);

  const startEdit = (): void => {
    setDrafts(Object.fromEntries(rows.map((row) => [row.name, row.current?.value ?? ""])));
    setConfirmed(new Set());
    update.reset();
    setEditing(true);
  };

  const save = (): void => {
    update.mutate(changes, {
      onSuccess: () => {
        toast({ message: t("attributes.saveSuccess"), kind: "success" });
        setEditing(false);
      },
    });
  };

  const nameOf = (row: AttributeRow<Schemas["CreativeDetailAttribute"]>): string =>
    t(`attributes.names.${row.name}`, { defaultValue: row.name });

  const toggleConfirm = (name: string): void => {
    const next = new Set(confirmed);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setConfirmed(next);
  };

  return (
    <Panel
      title={t("attributes.title")}
      headingLevel={2}
      bodyClassName="p-0"
      actions={
        <>
          <span data-testid="attribute-coverage" className="num text-label font-normal text-foreground-muted">
            {t("attributes.coverage", { filled, total: rows.length })}
          </span>
          {canEdit && !editing ? (
            <Button variant="secondary" onClick={startEdit}>
              <Pencil aria-hidden="true" className="size-3.5" />
              {t("attributes.edit")}
            </Button>
          ) : null}
        </>
      }
    >
      {scope === null || editing ? null : (
        <p className="border-b border-border px-4 py-2 text-caption text-foreground-muted">
          {t("attributes.scope", {
            app: appName,
            os: scope.os === null ? "" : ` · ${tc(`filters.${scope.os}`)}`,
            window: formatDayRange(window.from, window.to) ?? "",
          })}
        </p>
      )}
      <div ref={scroller} className="@container overflow-x-auto">
        <table ref={table} className="w-full border-separate border-spacing-0">
          <caption className="sr-only">{t("attributes.caption")}</caption>
          <thead>
            <tr>
              {(["name", "value"] as const).map((key) => (
                <th key={key} scope="col" className={headerClass}>
                  {t(`attributes.${key}`)}
                </th>
              ))}
              {editing
                ? null
                : NUMBER_COLUMNS.map((column) => (
                    <th key={column} scope="col" className={cn(headerClass, "text-right", numberColumnClass(column))}>
                      {t(`attributes.numbers.${column}`)}
                    </th>
                  ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const issue = issues.get(row.name);
              const suggestions = isKnownAttribute(row.name) ? ATTRIBUTE_SUGGESTIONS[row.name] : [];
              const listId = `attr-options-${row.name}`;
              return (
                <tr key={row.name}>
                  <th
                    scope="row"
                    className="h-8 border-b border-border px-3 text-left text-table font-medium whitespace-nowrap"
                  >
                    {nameOf(row)}
                  </th>
                  <td className="h-8 border-b border-border px-3 text-table">
                    {editing ? (
                      <div className="flex flex-col gap-0.5 py-1">
                        <input
                          aria-label={t("attributes.inputLabel", { name: nameOf(row) })}
                          aria-invalid={issue !== undefined}
                          list={listId}
                          value={drafts[row.name] ?? ""}
                          onChange={(event) => {
                            setDrafts({ ...drafts, [row.name]: event.target.value });
                          }}
                          className={cn(
                            "h-7 w-full min-w-32 rounded-control border bg-surface px-2 text-table",
                            issue === undefined ? "border-border-strong" : "border-destructive",
                          )}
                        />
                        <datalist id={listId}>
                          {suggestions.map((value) => (
                            <option key={value} value={value} />
                          ))}
                        </datalist>
                        {issue === undefined ? null : (
                          <span role="alert" className="text-caption text-destructive">
                            {t(`attributes.errors.${issue}`)}
                          </span>
                        )}
                        {isClearedValue(row, drafts[row.name] ?? "") ? (
                          <span className="text-caption text-foreground-muted">{t("attributes.clearHint")}</span>
                        ) : null}
                        {row.current === null ? null : (
                          <span className="inline-flex items-center gap-2 whitespace-nowrap">
                            <SourceBadge source={row.current.source} />
                            <AttributeBasisTag attribute={row.current} name={nameOf(row)} />
                            <LowConfidenceDot attribute={row.current} />
                            {canConfirm(row) && drafts[row.name]?.trim() === row.current.value ? (
                              <label className={confirmClass}>
                                <input
                                  type="checkbox"
                                  aria-label={t("attributes.confirmLabel", { name: nameOf(row) })}
                                  checked={confirmed.has(row.name)}
                                  onChange={() => {
                                    toggleConfirm(row.name);
                                  }}
                                  className="size-[15px] accent-primary"
                                />
                                {t("attributes.confirm")}
                              </label>
                            ) : null}
                          </span>
                        )}
                      </div>
                    ) : row.current === null ? (
                      <PendingValue value={null} reason={t("attributes.empty")} />
                    ) : (
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <span className={cn(isThumbnailGuess(row.current) && "text-foreground-muted")}>
                          {row.current.value}
                        </span>
                        {typicalOf(row.name, row.current.value) ? <TypicalMark /> : null}
                        <SourceBadge source={row.current.source} />
                        <AttributeBasisTag attribute={row.current} name={nameOf(row)} />
                        <LowConfidenceDot attribute={row.current} />
                      </span>
                    )}
                  </td>
                  {editing ? null : (
                    <NumberCells
                      state={row.current === null ? "idle" : numbers}
                      row={row.current === null ? undefined : findRow(items, row.name, row.current.value)}
                      appRoas={appRoas}
                    />
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {numbers === "loading" && !editing ? (
        <span role="status" className="sr-only">
          {tm("state.loading")}
        </span>
      ) : null}
      {numbers === "error" && !editing ? (
        <div
          role="alert"
          className="flex items-center gap-2 border-t border-border px-4 py-2 text-caption text-destructive"
        >
          {t("attributes.numbersError")}
          <Button
            variant="secondary"
            onClick={() => {
              void performance.refetch();
            }}
          >
            {tm("state.retry")}
          </Button>
        </div>
      ) : null}
      {editing ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
          {update.isError ? (
            <span role="alert" className="text-table text-destructive">
              {errorTitle(t, update.error)}
            </span>
          ) : (
            <span className="text-caption text-foreground-muted">{t("attributes.manualHint")}</span>
          )}
          <div className="ml-auto flex gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(false);
              }}
            >
              {tc("overlay.cancel")}
            </Button>
            <Button loading={update.isPending} disabled={changes.length === 0 || issues.size > 0} onClick={save}>
              {t("attributes.save")}
            </Button>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
