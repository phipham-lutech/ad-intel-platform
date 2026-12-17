import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";
import { useToast } from "../../../components/Toast";
import { Tooltip } from "../../../components/Tooltip";
import { useEvenColumns } from "../../../components/useEvenColumns";
import { useUpdateAttributes } from "../api";
import {
  ATTRIBUTE_SUGGESTIONS,
  buildAttributeRows,
  buildAttributeUpdate,
  canConfirm,
  isClearedValue,
  isKnownAttribute,
  isTrusted,
  validateAttributeValue,
} from "../attributes";
import { errorTitle } from "../errors";

import type { Schemas } from "../../../api/client";
import type { AttributeRow } from "../attributes";

interface AttributePanelProps {
  creativeId: string;
  attributes: readonly Schemas["AttributeValue"][];
  canEdit: boolean;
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

function ConfidenceCell({ attribute }: { attribute: Schemas["AttributeValue"] }) {
  const { t } = useTranslation("creatives");
  const value = Number(attribute.confidence).toFixed(2);
  if (isTrusted(attribute)) return <span className="num text-table">{value}</span>;
  return (
    <Tooltip content={t("attributes.lowConfidence")}>
      <span tabIndex={0} className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
        <span className="num text-table">{value}</span>
        <span className="sr-only">{t("attributes.lowConfidenceLabel")}</span>
      </span>
    </Tooltip>
  );
}

export function AttributePanel({ creativeId, attributes, canEdit }: AttributePanelProps) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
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

  const nameOf = (row: AttributeRow): string => t(`attributes.names.${row.name}`, { defaultValue: row.name });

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
      <div ref={scroller} className="overflow-x-auto">
        <table ref={table} className="w-full border-separate border-spacing-0">
          <caption className="sr-only">{t("attributes.caption")}</caption>
          <thead>
            <tr>
              {(["name", "value", "source", "confidence"] as const).map((key) => (
                <th key={key} scope="col" className={cn(headerClass, key === "confidence" && "text-right")}>
                  {t(`attributes.${key}`)}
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
                      </div>
                    ) : row.current === null ? (
                      <PendingValue value={null} reason={t("attributes.empty")} />
                    ) : (
                      row.current.value
                    )}
                  </td>
                  <td className="h-8 border-b border-border px-3">
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      {row.current === null ? null : <SourceBadge source={row.current.source} />}
                      {editing && canConfirm(row) && drafts[row.name]?.trim() === row.current?.value ? (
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
                  </td>
                  <td className="h-8 border-b border-border px-3 text-right">
                    {row.current === null ? null : <ConfidenceCell attribute={row.current} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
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
