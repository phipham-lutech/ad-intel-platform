import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { DEFAULT_FILTERS, filtersToSearch } from "../../components/filters";
import { PageHeader } from "../../components/PageHeader";

import { CampaignTable } from "./CampaignTable";
import { CampaignToolbar } from "./CampaignToolbar";
import { CampaignDrawer } from "./drawer/CampaignDrawer";
import { DEFAULT_SORT, PAGE_SIZE, useCampaignList } from "./useCampaignList";
import { useGlobalFilters } from "./useGlobalFilters";

import type { FilterSearch, FilterState } from "../../components/filters";
import type { Label } from "../../components/LabelBadge";
import type { ListSort } from "./useCampaignList";

const SEARCH_DEBOUNCE_MS = 300;

const useCampaignDrawer = () => {
  const { campaign } = useSearch({ from: "/campaigns" });
  const navigate = useNavigate({ from: "/campaigns" });
  const router = useRouter();
  const openedHere = useRef(false);
  const [shownId, setShownId] = useState(campaign);
  if (campaign !== undefined && campaign !== shownId) setShownId(campaign);

  return {
    openId: campaign,
    shownId,
    open: (id: string) => {
      openedHere.current = true;
      void navigate({ search: (previous) => ({ ...previous, campaign: id }) });
    },
    close: () => {
      if (openedHere.current) {
        openedHere.current = false;
        router.history.back();
        return;
      }
      void navigate({ search: (previous) => ({ ...previous, campaign: undefined }), replace: true });
    },
  };
};

const useListFilters = () => {
  const { label, q } = useSearch({ from: "/campaigns" });
  const navigate = useNavigate({ from: "/campaigns" });
  const filters = useGlobalFilters();
  const activeLabel: Label | "all" = label ?? "all";
  const [draft, setDraft] = useState(q ?? "");
  const [search, setSearch] = useState(q ?? "");

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = draft.trim();
      setSearch(next);
      void navigate({
        search: (previous) => ({ ...previous, q: next === "" ? undefined : next }),
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, navigate]);

  const filterSearch = (next: FilterState): FilterSearch => filtersToSearch(next);
  const filtersAreDefault = JSON.stringify(filters) === JSON.stringify(DEFAULT_FILTERS);

  return {
    filters,
    label: activeLabel,
    draft,
    search,
    setDraft,
    canClear: !filtersAreDefault || label !== undefined || draft !== "",
    setFilters: (next: FilterState) => {
      void navigate({ search: (previous) => ({ ...previous, ...filterSearch(next) }) });
    },
    setLabel: (next: Label | "all") => {
      void navigate({ search: (previous) => ({ ...previous, label: next === "all" ? undefined : next }) });
    },
    clear: () => {
      setDraft("");
      setSearch("");
      void navigate({
        search: (previous) => ({ ...previous, ...filterSearch(DEFAULT_FILTERS), label: undefined, q: undefined }),
      });
    },
  };
};

export function CampaignsPage() {
  const { t } = useTranslation("campaigns");
  const apps = useApps();
  const toolbar = useListFilters();
  const [sort, setSort] = useState<ListSort>(DEFAULT_SORT);

  const drawer = useCampaignDrawer();
  const list = useCampaignList(toolbar.filters, toolbar.label, sort, toolbar.search);
  const { query } = list;
  const rows = query.data?.items ?? [];

  let status: "ready" | "loading" | "error" = "ready";
  if (query.data === undefined) status = query.isError ? "error" : "loading";

  const from = rows.length === 0 ? 0 : list.page * PAGE_SIZE + 1;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("title")} meta={[t("meta.cohort")]} />
      <section aria-label={t("table.caption")} className="min-w-0 rounded-panel border border-border bg-surface">
        <CampaignToolbar
          filters={toolbar.filters}
          onFiltersChange={toolbar.setFilters}
          apps={apps.data ?? []}
          label={toolbar.label}
          onLabelChange={toolbar.setLabel}
          search={toolbar.draft}
          onSearchChange={toolbar.setDraft}
          canClear={toolbar.canClear}
          onClear={toolbar.clear}
        />
        <CampaignTable
          rows={rows}
          status={status}
          sort={sort}
          onSortChange={setSort}
          onOpen={(row) => {
            drawer.open(row.id);
          }}
          onRetry={() => {
            void query.refetch();
          }}
          pagination={{
            from,
            to: from === 0 ? 0 : from + rows.length - 1,
            hasPrevious: list.hasPrevious,
            hasNext: list.hasNext,
            onPrevious: list.goPrevious,
            onNext: list.goNext,
          }}
        />
      </section>
      {drawer.shownId === undefined ? null : (
        <CampaignDrawer
          key={drawer.shownId}
          campaignId={drawer.shownId}
          open={drawer.openId !== undefined}
          onClose={drawer.close}
        />
      )}
    </div>
  );
}
