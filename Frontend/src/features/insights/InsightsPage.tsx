import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { useUrlFilters } from "../../app/urlFilters";
import { ListToolbar } from "../../components/ListToolbar";
import { PageHeader } from "../../components/PageHeader";
import { TabPanel, Tabs } from "../../components/Tabs";

import { AttributePerformanceTab } from "./AttributePerformanceTab";
import { InsightQueue } from "./InsightQueue";
import { LiftPanel } from "./LiftPanel";
import { DEFAULT_INSIGHTS_TAB, INSIGHTS_TABS, parseInsightsTab } from "./tabs";
import { WinningPatternTab } from "./WinningPatternTab";

export function InsightsPage() {
  const { t } = useTranslation("insights");
  const navigate = useNavigate();
  const search: Record<string, unknown> = useSearch({ strict: false });
  const apps = useApps();
  const { filters, defaultRange, setFilters, clear } = useUrlFilters();
  const tab = parseInsightsTab(search["tab"]);

  const chooseTab = (next: string): void => {
    const value = parseInsightsTab(next);
    void navigate({
      to: "/insights",
      search: (previous) => ({ ...previous, tab: value === DEFAULT_INSIGHTS_TAB ? undefined : value }),
    });
  };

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
      <Tabs
        items={INSIGHTS_TABS.map((value) => ({ value, label: t(`tabs.${value}`) }))}
        value={tab}
        onValueChange={chooseTab}
        ariaLabel={t("tabs.label")}
      >
        <TabPanel value="attributes" className="pt-4">
          <AttributePerformanceTab filters={filters} />
        </TabPanel>
        <TabPanel value="pattern" className="pt-4">
          <WinningPatternTab filters={filters} />
        </TabPanel>
        <TabPanel value="lift" className="flex flex-col gap-4 pt-4">
          <InsightQueue filters={filters} />
          <LiftPanel filters={filters} />
        </TabPanel>
      </Tabs>
    </div>
  );
}
