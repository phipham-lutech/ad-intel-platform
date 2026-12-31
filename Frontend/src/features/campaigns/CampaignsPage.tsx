import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { MAX_QUERY_LENGTH, useListFilters, useUrlDrawer } from "../../app/urlFilters";
import { pageSizeControl } from "../../app/useCursorPages";
import { ListToolbar } from "../../components/ListToolbar";
import { PageHeader } from "../../components/PageHeader";

import { CampaignTable } from "./CampaignTable";
import { CampaignDrawer } from "./drawer/CampaignDrawer";
import { DEFAULT_SORT, useCampaignList } from "./useCampaignList";

import type { ListSort } from "./useCampaignList";

export function CampaignsPage() {
  const { t } = useTranslation("campaigns");
  const apps = useApps();
  const list = useListFilters();
  const [sort, setSort] = useState<ListSort>(DEFAULT_SORT);
  const drawer = useUrlDrawer("campaign");
  const { query, fetchingPage, pagination } = useCampaignList(
    list.filters,
    list.label,
    sort,
    list.search,
    list.pageSize,
  );

  let status: "ready" | "loading" | "error" = "ready";
  if (query.data === undefined) status = query.isError ? "error" : "loading";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} meta={[t("meta.cohort")]} />
      <section aria-label={t("table.caption")} className="flex min-w-0 flex-col gap-4">
        <ListToolbar
          ariaLabel={t("toolbar.group")}
          filters={list.filters}
          onFiltersChange={list.setFilters}
          apps={apps.data ?? []}
          defaultRange={list.defaultRange}
          search={{
            label: t("search.label"),
            placeholder: t("search.placeholder"),
            value: list.draft,
            onChange: list.setDraft,
            maxLength: MAX_QUERY_LENGTH,
          }}
          label={{ value: list.label, onChange: list.setLabel }}
          onClear={list.clear}
        />
        <CampaignTable
          rows={query.data?.items ?? []}
          status={status}
          sort={sort}
          onSortChange={setSort}
          busy={fetchingPage}
          onOpen={(row) => {
            drawer.open(row.id);
          }}
          onRetry={() => {
            void query.refetch();
          }}
          pagination={{ ...pagination, pageSize: pageSizeControl(list.pageSize, list.setPageSize) }}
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
