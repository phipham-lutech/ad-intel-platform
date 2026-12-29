import { Link } from "@tanstack/react-router";
import { Maximize2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../../app/api";
import { useUrlFilters } from "../../../app/urlFilters";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { filterWindow } from "../../../components/filters";
import { TabPanel, Tabs } from "../../../components/Tabs";
import { useCampaign, useCampaignCountries, useCampaignDaily } from "../api";

import { COUNTRY_TABLE_ID, DetailTab } from "./DetailTab";
import { DrawerSubheader } from "./DrawerSubheader";
import { OverviewTab } from "./OverviewTab";

const NOT_FOUND_STATUS = 404;

type DrawerTab = "overview" | "detail";

const prefersReducedMotion = (): boolean =>
  typeof globalThis.matchMedia !== "function" || globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const isDrawerTab = (value: string): value is DrawerTab => value === "overview" || value === "detail";

interface CampaignDrawerProps {
  campaignId: string;
  open: boolean;
  onClose: () => void;
}

export function CampaignDrawer({ campaignId, open, onClose }: CampaignDrawerProps) {
  const { t } = useTranslation("campaigns");
  const { filters } = useUrlFilters();
  const range = useMemo(() => filterWindow(filters), [filters]);
  const campaign = useCampaign(campaignId, range);
  const daily = useCampaignDaily(campaignId, range);
  const countries = useCampaignCountries(campaignId, range);
  const [tab, setTab] = useState<DrawerTab>("overview");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTab("overview");
  }

  const showAllCountries = (): void => {
    setTab("detail");
    requestAnimationFrame(() => {
      const target = document.getElementById(COUNTRY_TABLE_ID);
      target?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    });
  };

  const notFound = campaign.error instanceof ApiError && campaign.error.status === NOT_FOUND_STATUS;
  const title = campaign.data?.name ?? t("drawer.loadingTitle");

  const fullPage = (
    <Link
      to="/campaigns/$campaignId"
      params={{ campaignId }}
      aria-label={t("drawer.openFull")}
      className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-table font-medium text-primary hover:bg-primary-soft"
    >
      <Maximize2 aria-hidden="true" className="size-3.5" />
      <span className="hidden md:inline">{t("drawer.openFull")}</span>
    </Link>
  );

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      size="wide"
      flush
      focusContentOnOpen
      actions={notFound ? undefined : fullPage}
      subheader={
        notFound ? undefined : (
          <DrawerSubheader
            campaign={campaign.data}
            campaignError={campaign.isError}
            daily={daily.data}
            dailyError={daily.isError}
            range={range}
          />
        )
      }
    >
      {notFound ? (
        <EmptyState title={t("detail.notFoundTitle")} description={t("detail.notFoundHint")} />
      ) : (
        <Tabs
          items={[
            { value: "overview", label: t("drawer.tabOverview") },
            { value: "detail", label: t("drawer.tabDetail") },
          ]}
          value={tab}
          ariaLabel={t("drawer.tabsLabel")}
          onValueChange={(value) => {
            if (isDrawerTab(value)) setTab(value);
          }}
          className="@container"
          barClassName="sticky top-0 z-[4] bg-surface px-6 max-sm:px-4"
        >
          <TabPanel value="overview" className="px-6 py-5 outline-none max-sm:px-4">
            <OverviewTab
              campaign={campaign}
              daily={daily}
              countries={countries}
              onShowAllCountries={showAllCountries}
            />
          </TabPanel>
          <TabPanel value="detail" className="px-6 py-5 outline-none max-sm:px-4">
            <DetailTab campaign={campaign} daily={daily} countries={countries} />
          </TabPanel>
        </Tabs>
      )}
    </Drawer>
  );
}
