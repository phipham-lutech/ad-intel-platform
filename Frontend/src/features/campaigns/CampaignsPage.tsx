import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { LABELS } from "../../components/LabelBadge";
import { PageHeader } from "../../components/PageHeader";
import { Tabs } from "../../components/Tabs";

import { CampaignTable } from "./CampaignTable";
import { CampaignDrawer } from "./drawer/CampaignDrawer";
import { DEFAULT_SORT, PAGE_SIZE, useCampaignList } from "./useCampaignList";
import { useGlobalFilters } from "./useGlobalFilters";

import type { Label } from "../../components/LabelBadge";
import type { ListSort } from "./useCampaignList";

type Tab = Label | "all";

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

const isTab = (value: string): value is Tab => value === "all" || LABELS.some((label) => label === value);

export function CampaignsPage() {
  const { t } = useTranslation("campaigns");
  const { t: tc } = useTranslation("components");
  const filters = useGlobalFilters();
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<ListSort>(DEFAULT_SORT);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(draft.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [draft]);

  const drawer = useCampaignDrawer();
  const list = useCampaignList(filters, tab, sort, search);
  const { query } = list;
  const rows = query.data?.items ?? [];

  let status: "ready" | "loading" | "error" = "ready";
  if (query.data === undefined) status = query.isError ? "error" : "loading";

  const from = rows.length === 0 ? 0 : list.page * PAGE_SIZE + 1;

  const tabs = [
    { value: "all", label: t("tabs.all") },
    ...LABELS.map((label) => ({ value: label, label: tc(`label.${label}`) })),
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("title")} meta={[t("meta.cohort")]} />
      <section aria-label={t("table.caption")} className="min-w-0 rounded-panel border border-border bg-surface">
        <Tabs
          items={tabs}
          value={tab}
          ariaLabel={t("tabs.label")}
          onValueChange={(value) => {
            if (isTab(value)) setTab(value);
          }}
          trailing={
            <label className="relative block">
              <span className="sr-only">{t("search.label")}</span>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-muted"
              />
              <input
                type="search"
                value={draft}
                placeholder={t("search.placeholder")}
                onChange={(event) => {
                  setDraft(event.target.value);
                }}
                className="h-8 w-52 rounded-control border border-border-strong bg-surface pr-2.5 pl-8 text-table placeholder:text-foreground-subtle hover:border-foreground-subtle"
              />
            </label>
          }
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
