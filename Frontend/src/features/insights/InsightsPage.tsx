import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { useUrlFilters } from "../../app/urlFilters";
import { cn } from "../../components/cn";
import { ListToolbar } from "../../components/ListToolbar";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { TabPanel, Tabs } from "../../components/Tabs";

import { useHasLift } from "./api";
import { CostKindsScreen } from "./CostKindsScreen";
import { InsightQueue } from "./InsightQueue";
import { LiftPanel } from "./LiftPanel";
import { DEFAULT_INSIGHTS_TAB, INSIGHTS_TABS, parseInsightsTab } from "./tabs";

import type { ReactNode } from "react";

export function InsightsPage() {
  const { t } = useTranslation("insights");
  const navigate = useNavigate();
  const search: Record<string, unknown> = useSearch({ strict: false });
  const apps = useApps();
  const { filters, defaultRange, setFilters, clear } = useUrlFilters();
  const tab = parseInsightsTab(search["tab"]);
  const hasLift = useHasLift();
  // A link to Lift still opens it when the check fails, so its own panels can say what went wrong.
  const showLift = hasLift.data === true || (hasLift.isError && tab === "lift");

  const chooseTab = (next: string): void => {
    const value = parseInsightsTab(next);
    void navigate({
      to: "/insights",
      search: (previous) => ({ ...previous, tab: value === DEFAULT_INSIGHTS_TAB ? undefined : value }),
    });
  };

  let lift: ReactNode = null;
  if (showLift) {
    lift = (
      <>
        <InsightQueue filters={filters} />
        <LiftPanel filters={filters} />
      </>
    );
  } else if (hasLift.isPending) {
    lift = (
      <div role="status" aria-busy="true" aria-label={t("tabs.checking")} className="flex flex-col gap-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-60 w-full" />
      </div>
    );
  }
  const shown = lift === null ? DEFAULT_INSIGHTS_TAB : tab;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("page.title")} />
      <ListToolbar
        ariaLabel={t("toolbar.group")}
        filters={filters}
        defaultRange={defaultRange}
        onFiltersChange={setFilters}
        apps={apps.data ?? []}
        onClear={clear}
      />
      {/* Only the bar comes and goes: the panels keep their place, so finding Lift does not remount the screen. */}
      <Tabs
        items={showLift ? INSIGHTS_TABS.map((value) => ({ value, label: t(`tabs.${value}`) })) : []}
        value={shown}
        onValueChange={chooseTab}
        ariaLabel={t("tabs.label")}
        barClassName={showLift ? undefined : "hidden"}
      >
        <TabPanel value="kinds" className={cn(showLift && "pt-4")}>
          <CostKindsScreen filters={filters} onFiltersChange={setFilters} />
        </TabPanel>
        <TabPanel value="lift" className={cn("flex flex-col gap-4", showLift && "pt-4")}>
          {lift}
        </TabPanel>
      </Tabs>
    </div>
  );
}
