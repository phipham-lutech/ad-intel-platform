import { useNavigate, useSearch } from "@tanstack/react-router";
import { Info, LayoutGrid, Rows3, Search } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { parseFilters } from "../../components/filters";
import { LABELS } from "../../components/LabelBadge";
import { PageHeader } from "../../components/PageHeader";
import { SelectField } from "../../components/SelectField";
import { Skeleton } from "../../components/Skeleton";
import { Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";
import { Tooltip } from "../../components/Tooltip";

import { useCreatives, useMergeCreatives } from "./api";
import { ATTRIBUTE_NAMES, MAX_VALUE_LENGTH, valueSuggestionsFor } from "./attributes";
import { SORT_BY_COLUMN, useCreativeColumns } from "./components/CreativeColumns";
import { CreativeGrid } from "./components/CreativeGrid";
import { MergeDialog } from "./components/MergeDialog";
import { errorTitle } from "./errors";
import { useCreativePermissions } from "./permissions";
import { useDebouncedValue } from "./useDebouncedValue";

import type { Schemas } from "../../api/client";
import type { DataTableSort } from "../../components/DataTable";
import type { CreativeRow } from "./components/CreativeColumns";

const PAGE_SIZE = 24;
const MIN_MERGE = 2;
const SEARCH_DEBOUNCE_MS = 250;
const TAB_VALUES = ["all", ...LABELS] as const;
const DEFAULT_SORT: DataTableSort = { columnId: "spend", direction: "desc" };

type View = "table" | "grid";

const toLabel = (value: string): Schemas["Label"] | undefined => LABELS.find((label) => label === value);

const sortKeyOf = (sort: DataTableSort | null): Schemas["CreativeSort"] | undefined =>
  sort === null ? undefined : SORT_BY_COLUMN[sort.columnId];

const fieldClass = cn(
  "h-8 min-w-0 rounded-control border border-border-strong bg-surface pr-2.5 pl-8 text-table text-foreground",
  "placeholder:text-foreground-subtle hover:border-foreground-subtle",
);

export function CreativesPage() {
  const { t } = useTranslation("creatives");
  const { t: tl } = useTranslation("components");
  const { toast } = useToast();
  const navigate = useNavigate();
  const search: Record<string, unknown> = useSearch({ strict: false });
  const filters = parseFilters(search);
  const { canMerge } = useCreativePermissions();

  const [tab, setTab] = useState<string>("all");
  const [text, setText] = useState("");
  const [attribute, setAttribute] = useState("");
  const [attributeValue, setAttributeValue] = useState("");
  const [missing, setMissing] = useState(false);
  const [view, setView] = useState<View>("table");
  const [sort, setSort] = useState<DataTableSort | null>(DEFAULT_SORT);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [selected, setSelected] = useState<ReadonlyMap<string, string>>(new Map());
  const [mergeOpen, setMergeOpen] = useState(false);

  const showHookRate = filters.platform !== "all";
  const filterKey = [filters.app, filters.os, filters.platform, filters.range].join("|");
  const [seenFilterKey, setSeenFilterKey] = useState(filterKey);
  if (seenFilterKey !== filterKey) {
    setSeenFilterKey(filterKey);
    setSelected(new Map());
    setCursors([undefined]);
  }
  if (!showHookRate && sort?.columnId === "hookRate") setSort(DEFAULT_SORT);

  const debouncedText = useDebouncedValue(text, SEARCH_DEBOUNCE_MS);
  const debouncedValue = useDebouncedValue(attributeValue, SEARCH_DEBOUNCE_MS);
  const valueListId = useId();
  const page = cursors.length - 1;
  const query = useCreatives(filters, {
    label: toLabel(tab),
    q: debouncedText,
    attribute,
    attributeValue: debouncedValue,
    missingAttributes: missing,
    sort: sortKeyOf(sort),
    order: sort?.direction,
    cursor: cursors[page],
    limit: PAGE_SIZE,
  });
  const merge = useMergeCreatives();
  const data = query.data;
  const rows = data?.items ?? [];
  const columns = useCreativeColumns(showHookRate);
  const status = query.isError ? "error" : data ? "ready" : "loading";
  const hasActiveFilter = tab !== "all" || text !== "" || attribute !== "" || missing;

  const resetPaging = (): void => {
    setCursors([undefined]);
  };

  const resetFilterView = (): void => {
    setSelected(new Map());
    resetPaging();
  };

  const clearFilters = (): void => {
    setTab("all");
    setText("");
    setAttribute("");
    setAttributeValue("");
    setMissing(false);
    resetFilterView();
  };

  const openCreative = (row: CreativeRow): void => {
    void navigate({ to: "/creatives/$creativeId", params: { creativeId: row.id }, search: (previous) => previous });
  };

  const toggleRow = (row: CreativeRow): void => {
    const next = new Map(selected);
    if (next.has(row.id)) next.delete(row.id);
    else next.set(row.id, row.display_name);
    setSelected(next);
  };

  const changeSelection = (ids: ReadonlySet<string>): void => {
    const next = new Map<string, string>();
    for (const id of ids) {
      const name = rows.find((row) => row.id === id)?.display_name ?? selected.get(id);
      if (name !== undefined) next.set(id, name);
    }
    for (const [id, name] of selected) if (!rows.some((row) => row.id === id)) next.set(id, name);
    setSelected(next);
  };

  const confirmMerge = (targetId: string): void => {
    const sourceIds = [...selected.keys()].filter((id) => id !== targetId);
    merge.mutate(
      { target_id: targetId, source_ids: sourceIds },
      {
        onSuccess: () => {
          toast({ message: t("merge.success", { count: sourceIds.length + 1 }), kind: "success" });
          setSelected(new Map());
          setMergeOpen(false);
          resetPaging();
        },
      },
    );
  };

  const attributeOptions = [
    { value: "", label: t("toolbar.anyAttribute") },
    ...ATTRIBUTE_NAMES.map((name) => ({ value: name, label: t(`attributes.names.${name}`) })),
  ];
  const valueSuggestions =
    attribute === ""
      ? []
      : valueSuggestionsFor(
          attribute,
          rows.map((row) => row.attributes),
        );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="relative inline-flex">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-2.5 size-4 text-foreground-subtle"
        />
        <input
          type="search"
          aria-label={t("toolbar.search")}
          placeholder={t("toolbar.searchPlaceholder")}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            resetFilterView();
          }}
          className={cn(fieldClass, "w-48")}
        />
      </span>
      <SelectField
        label={t("toolbar.attribute")}
        value={attribute}
        options={attributeOptions}
        onChange={(next) => {
          setAttribute(next);
          setAttributeValue("");
          resetFilterView();
        }}
      />
      <input
        type="text"
        aria-label={t("toolbar.attributeValue")}
        placeholder={t("toolbar.anyValue")}
        list={valueListId}
        maxLength={MAX_VALUE_LENGTH}
        value={attributeValue}
        disabled={attribute === ""}
        onChange={(event) => {
          setAttributeValue(event.target.value);
          resetFilterView();
        }}
        className={cn(
          fieldClass,
          "w-40 pl-2.5 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60",
          "[&::-webkit-calendar-picker-indicator]:hidden!",
        )}
      />
      <datalist id={valueListId}>
        {valueSuggestions.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 text-table text-foreground-muted">
        <input
          type="checkbox"
          checked={missing}
          onChange={(event) => {
            setMissing(event.target.checked);
            resetFilterView();
          }}
          className="size-[15px] accent-primary"
        />
        {t("toolbar.missingAttributes")}
      </label>
      <div role="group" aria-label={t("toolbar.view")} className="inline-flex gap-1">
        <Button
          variant={view === "table" ? "secondary" : "ghost"}
          iconOnly
          aria-label={t("toolbar.viewTable")}
          aria-pressed={view === "table"}
          onClick={() => {
            setView("table");
          }}
        >
          <Rows3 aria-hidden="true" className="size-4" />
        </Button>
        <Button
          variant={view === "grid" ? "secondary" : "ghost"}
          iconOnly
          aria-label={t("toolbar.viewGrid")}
          aria-pressed={view === "grid"}
          onClick={() => {
            setView("grid");
          }}
        >
          <LayoutGrid aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </div>
  );

  const emptyState = (
    <EmptyState
      title={t("list.empty")}
      description={t("list.emptyHint")}
      action={
        hasActiveFilter ? (
          <Button variant="secondary" onClick={clearFilters}>
            {t("list.clearFilters")}
          </Button>
        ) : undefined
      }
    />
  );

  const pagination = {
    from: rows.length === 0 ? 0 : page * PAGE_SIZE + 1,
    to: page * PAGE_SIZE + rows.length,
    hasPrevious: page > 0,
    hasNext: data?.next_cursor !== null && data?.next_cursor !== undefined,
    onPrevious: () => {
      setCursors((current) => current.slice(0, -1));
    },
    onNext: () => {
      const next = data?.next_cursor;
      if (next !== null && next !== undefined) setCursors((current) => [...current, next]);
    },
  };

  let body;
  if (view === "table" || status !== "ready") {
    body = (
      <DataTable
        caption={t("list.caption")}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.display_name}
        status={status}
        skeletonRows={8}
        sort={sort}
        onSortChange={(next) => {
          setSort(next);
          resetPaging();
        }}
        onRowClick={openCreative}
        selection={canMerge ? { selectedIds: new Set(selected.keys()), onChange: changeSelection } : undefined}
        pagination={rows.length === 0 && page === 0 ? undefined : pagination}
        emptyState={emptyState}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (rows.length === 0) {
    body = emptyState;
  } else {
    body = (
      <>
        <CreativeGrid
          rows={rows}
          selectedIds={new Set(selected.keys())}
          onToggle={toggleRow}
          onOpen={openCreative}
          selectable={canMerge}
        />
        <div className="flex items-center gap-2 px-4 pb-3 text-label font-normal text-foreground-muted">
          <span className="num !text-left">{`${String(pagination.from)}–${String(pagination.to)}`}</span>
          <div className="ml-auto flex gap-1">
            <Button variant="ghost" disabled={!pagination.hasPrevious} onClick={pagination.onPrevious}>
              {tl("table.previous")}
            </Button>
            <Button variant="ghost" disabled={!pagination.hasNext} onClick={pagination.onNext}>
              {tl("table.next")}
            </Button>
          </div>
        </div>
      </>
    );
  }

  const tabs = TAB_VALUES.map((value) => ({ value, label: value === "all" ? t("tabs.all") : tl(`label.${value}`) }));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("page.title")}
        meta={[
          data ? (
            t(data.next_cursor === null ? "page.count" : "page.countMore", { count: page * PAGE_SIZE + rows.length })
          ) : (
            <Skeleton key="count" className="h-3 w-16" />
          ),
        ]}
        actions={
          canMerge ? (
            <Tooltip content={t("toolbar.mergeHint")}>
              <span>
                <Button
                  disabled={selected.size < MIN_MERGE}
                  onClick={() => {
                    merge.reset();
                    setMergeOpen(true);
                  }}
                >
                  {selected.size === 0 ? t("toolbar.merge") : t("toolbar.mergeCount", { count: selected.size })}
                </Button>
              </span>
            </Tooltip>
          ) : undefined
        }
      />
      <section aria-label={t("list.caption")} className="min-w-0 rounded-panel border border-border bg-surface">
        <Tabs
          items={tabs}
          value={tab}
          onValueChange={(next) => {
            setTab(next);
            resetFilterView();
          }}
          ariaLabel={t("tabs.aria")}
          trailing={
            !showHookRate ? (
              <Tooltip content={t("toolbar.hookRateHidden")}>
                <span tabIndex={0} aria-label={t("toolbar.hookRateHiddenLabel")} className="text-foreground-subtle">
                  <Info aria-hidden="true" className="size-4" />
                </span>
              </Tooltip>
            ) : undefined
          }
        />
        <div className="border-b border-border px-4 py-2.5">{toolbar}</div>
        {body}
      </section>
      <MergeDialog
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        candidates={[...selected.entries()].map(([id, name]) => ({ id, name }))}
        loading={merge.isPending}
        errorMessage={merge.isError ? errorTitle(t, merge.error) : null}
        onConfirm={confirmMerge}
      />
    </div>
  );
}
