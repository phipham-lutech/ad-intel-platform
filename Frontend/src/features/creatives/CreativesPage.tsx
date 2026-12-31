import { Info, LayoutGrid, Rows3 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { MAX_QUERY_LENGTH, useListFilters, useUrlDrawer, useUrlText } from "../../app/urlFilters";
import { pageSizeControl, useCursorPages } from "../../app/useCursorPages";
import { Button } from "../../components/Button";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ListToolbar } from "../../components/ListToolbar";
import { PageHeader } from "../../components/PageHeader";
import { PaginationBar } from "../../components/PaginationBar";
import { useToast } from "../../components/Toast";
import { Tooltip } from "../../components/Tooltip";
import { useListTop } from "../../components/useListTop";

import { useCreatives, useMergeCreatives } from "./api";
import { valueSuggestionsFor } from "./attributes";
import { AttributeFilter } from "./components/AttributeFilter";
import { SORT_BY_COLUMN, useCreativeColumns } from "./components/CreativeColumns";
import { CreativeGrid } from "./components/CreativeGrid";
import { MergeDialog } from "./components/MergeDialog";
import { useSummaryMeta } from "./components/summaryMeta";
import { CreativeDrawer } from "./detail/CreativeDrawer";
import { errorTitle } from "./errors";
import { useCreativePermissions } from "./permissions";

import type { DataTableSort } from "../../components/DataTable";
import type { CreativeRow } from "./components/CreativeColumns";

const MIN_MERGE = 2;
const DEFAULT_SORT: DataTableSort = { columnId: "spend", direction: "desc" };
const OWN_KEYS = ["attribute", "attribute_value"] as const;

type View = "table" | "grid";
type Selection = ReadonlyMap<string, string>;

const NONE: Selection = new Map();

// Picks belong to the filtered list they were made in; another list starts with none.
const useSelection = (scope: string) => {
  const [state, setState] = useState({ scope, picked: NONE });
  return {
    selected: state.scope === scope ? state.picked : NONE,
    setSelected: (picked: Selection) => {
      setState({ scope, picked });
    },
  };
};

function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const { t } = useTranslation("creatives");
  const options = [
    { value: "table", label: t("toolbar.viewTable"), Icon: Rows3 },
    { value: "grid", label: t("toolbar.viewGrid"), Icon: LayoutGrid },
  ] as const;
  return (
    <div role="group" aria-label={t("toolbar.view")} className="inline-flex gap-1">
      {options.map(({ value, label, Icon }) => (
        <Button
          key={value}
          variant={view === value ? "secondary" : "ghost"}
          iconOnly
          aria-label={label}
          aria-pressed={view === value}
          onClick={() => {
            onChange(value);
          }}
        >
          <Icon aria-hidden="true" className="size-4" />
        </Button>
      ))}
    </div>
  );
}

export function CreativesPage() {
  const { t } = useTranslation("creatives");
  const { toast } = useToast();
  const apps = useApps();
  const list = useListFilters(OWN_KEYS);
  const attribute = useUrlText("attribute").value;
  const attributeValue = useUrlText("attribute_value");
  const view: View = useUrlText("view").value === "grid" ? "grid" : "table";
  const drawer = useUrlDrawer("creative");
  const { canMerge } = useCreativePermissions();
  const { filters, label, search, pageSize } = list;

  const [sort, setSort] = useState<DataTableSort>(DEFAULT_SORT);
  const [mergeOpen, setMergeOpen] = useState(false);
  const showHookRate = filters.platform !== "all";
  if (!showHookRate && sort.columnId === "hookRate") setSort(DEFAULT_SORT);

  const scope = JSON.stringify([filters, label, search, attribute, attributeValue.value]);
  const { selected, setSelected } = useSelection(scope);
  const pages = useCursorPages(JSON.stringify([scope, sort, pageSize]));
  const query = useCreatives(filters, {
    label: label === "all" ? undefined : label,
    q: search,
    attribute,
    attributeValue: attributeValue.value,
    sort: SORT_BY_COLUMN[sort.columnId],
    order: sort.direction,
    cursor: pages.cursor,
    limit: pageSize,
  });
  const gridTop = useRef<HTMLDivElement>(null);
  const merge = useMergeCreatives();
  const summaryMeta = useSummaryMeta(filters);
  const columns = useCreativeColumns(showHookRate);
  const data = query.data;
  const rows = data?.items ?? [];
  const busy = query.isFetching && query.isPlaceholderData;

  let status: "ready" | "loading" | "error" = "ready";
  if (query.isError) status = "error";
  else if (data === undefined) status = "loading";

  const clearFilters = (): void => {
    attributeValue.setDraft("");
    list.clear();
  };

  const openCreative = (row: CreativeRow): void => {
    drawer.open(row.id);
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
          setSelected(NONE);
          setMergeOpen(false);
          pages.goFirst();
        },
      },
    );
  };

  const pagination = {
    ...pages.paginate(data, pageSize),
    pageSize: pageSizeControl(pageSize, list.setPageSize),
  };
  useListTop(gridTop, pagination.from);

  const emptyState = <EmptyState title={t("list.empty")} description={t("list.emptyHint")} />;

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
        busy={busy}
        sort={sort}
        onSortChange={(next) => {
          setSort(next ?? DEFAULT_SORT);
        }}
        alwaysSorted
        onRowClick={openCreative}
        selection={canMerge ? { selectedIds: new Set(selected.keys()), onChange: changeSelection } : undefined}
        pagination={pagination}
        emptyState={emptyState}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (rows.length === 0) {
    body = emptyState;
  } else {
    body = (
      <div ref={gridTop} className="scroll-mt-[var(--sticky-top)]">
        <CreativeGrid
          rows={rows}
          selectedIds={new Set(selected.keys())}
          onToggle={toggleRow}
          onOpen={openCreative}
          selectable={canMerge}
        />
        <PaginationBar pagination={pagination} busy={busy} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("page.title")}
        meta={summaryMeta}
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
      <section aria-label={t("list.caption")} className="flex min-w-0 flex-col gap-4">
        <ListToolbar
          ariaLabel={t("toolbar.group")}
          filters={filters}
          onFiltersChange={list.setFilters}
          apps={apps.data ?? []}
          defaultRange={list.defaultRange}
          search={{
            label: t("toolbar.search"),
            placeholder: t("toolbar.searchPlaceholder"),
            value: list.draft,
            onChange: list.setDraft,
            maxLength: MAX_QUERY_LENGTH,
          }}
          label={{ value: label, onChange: list.setLabel }}
          extra={
            <AttributeFilter
              attribute={attribute}
              onAttributeChange={(next) => {
                attributeValue.setDraft("");
                list.patch({ attribute: next === "" ? undefined : next, attribute_value: undefined });
              }}
              value={attributeValue.draft}
              onValueChange={attributeValue.setDraft}
              suggestions={
                attribute === ""
                  ? []
                  : valueSuggestionsFor(
                      attribute,
                      rows.map((row) => row.attributes),
                    )
              }
            />
          }
          extraActive={attribute === "" ? 0 : 1}
          trailing={
            <>
              {showHookRate ? null : (
                <Tooltip content={t("toolbar.hookRateHidden")}>
                  <span tabIndex={0} aria-label={t("toolbar.hookRateHiddenLabel")} className="text-foreground-subtle">
                    <Info aria-hidden="true" className="size-4" />
                  </span>
                </Tooltip>
              )}
              <ViewSwitch
                view={view}
                onChange={(next) => {
                  list.patch({ view: next === "grid" ? next : undefined }, true);
                }}
              />
            </>
          }
          onClear={clearFilters}
        />
        {body}
      </section>
      {drawer.shownId === undefined ? null : (
        <CreativeDrawer
          key={drawer.shownId}
          creativeId={drawer.shownId}
          filters={filters}
          open={drawer.openId !== undefined}
          onClose={drawer.close}
        />
      )}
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
