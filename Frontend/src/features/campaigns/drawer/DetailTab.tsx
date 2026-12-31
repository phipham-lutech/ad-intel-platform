import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../../app/api";
import { Panel } from "../../../components/Panel";
import { Skeleton } from "../../../components/Skeleton";
import { CohortPanel } from "../detail/CohortPanel";
import { CreativesPanel } from "../detail/CreativesPanel";
import { GatesPanel } from "../detail/GatesPanel";
import { RecommendationPanel } from "../detail/RecommendationPanel";
import { ScorePanel } from "../detail/ScorePanel";
import { VelocityPanel } from "../detail/VelocityPanel";
import { VelocityReadingView } from "../detail/VelocityReadout";
import { readVelocity } from "../detail/velocityVerdict";

import { CountryTablePanel } from "./CountryBlocks";
import { DailyTable } from "./DataTables";
import { BlockError, NoDelivery } from "./OverviewTab";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { CountryReport, DailyReport } from "../api";
import type { UseQueryResult } from "@tanstack/react-query";

export const COUNTRY_TABLE_ID = "campaign-drawer-countries";

const REQUEST_PERMISSION = "campaigns.request_recommendation";

interface DetailTabProps {
  campaign: UseQueryResult<Schemas["CampaignDetail"], ApiError>;
  daily: UseQueryResult<DailyReport, ApiError>;
  countries: UseQueryResult<CountryReport, ApiError>;
}

function TableSkeleton() {
  const { t } = useTranslation("common");
  return (
    <div role="status" aria-busy="true" data-testid="daily-table-skeleton" className="flex flex-col gap-2">
      <span className="sr-only">{t("state.loading")}</span>
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton key={index} className="h-6 w-full" />
      ))}
    </div>
  );
}

function DailyBlock({ daily }: { daily: DetailTabProps["daily"] }) {
  const { t } = useTranslation("campaigns");
  const report = daily.data;
  if (report === undefined && daily.isError) {
    return (
      <BlockError
        title={t("drawer.dailyError")}
        onRetry={() => {
          void daily.refetch();
        }}
      />
    );
  }
  if (report !== undefined && report.days.length === 0) return <NoDelivery />;
  return (
    <Panel title={t("drawer.table.title")} headingLevel={3} bodyClassName="p-0">
      {report === undefined ? <TableSkeleton /> : <DailyTable report={report} />}
    </Panel>
  );
}

function CampaignPanels({ campaign }: { campaign: Schemas["CampaignDetail"] }) {
  const { t } = useTranslation("campaigns");
  const me = useMe();
  const canRequest = me.data?.permissions.includes(REQUEST_PERMISSION) ?? false;
  const readingId = useId();
  const [readingOpen, setReadingOpen] = useState(false);
  const reading = useMemo(() => readVelocity(campaign.velocity), [campaign.velocity]);
  return (
    <>
      <div className="grid gap-7 @4xl:grid-cols-2">
        <CohortPanel curve={campaign.cohort_curve} />
        <VelocityPanel
          velocity={campaign.velocity}
          readingControl={{
            id: readingId,
            open: readingOpen,
            onToggle: () => {
              setReadingOpen((current) => !current);
            },
          }}
        />
      </div>
      {readingOpen ? (
        <Panel title={t("detail.reading.title")}>
          <VelocityReadingView id={readingId} reading={reading} />
        </Panel>
      ) : null}
      <div className="grid gap-7 @4xl:grid-cols-2">
        <GatesPanel gates={campaign.evaluation?.gates ?? campaign.gates} />
        <ScorePanel evaluation={campaign.evaluation} />
      </div>
      <CreativesPanel creatives={campaign.creatives} />
      <RecommendationPanel campaign={campaign} canRequest={canRequest} />
    </>
  );
}

export function DetailTab({ campaign, daily, countries }: DetailTabProps) {
  const { t } = useTranslation("campaigns");
  let panels = (
    <div className="grid gap-7 @4xl:grid-cols-2">
      <Skeleton className="h-64 rounded-panel" />
      <Skeleton className="h-64 rounded-panel" />
    </div>
  );
  if (campaign.data !== undefined) panels = <CampaignPanels campaign={campaign.data} />;
  else if (campaign.isError) {
    panels = (
      <BlockError
        title={t("drawer.campaignError")}
        onRetry={() => {
          void campaign.refetch();
        }}
      />
    );
  }
  return (
    <div className="flex flex-col gap-7">
      <DailyBlock daily={daily} />
      <CountryTablePanel id={COUNTRY_TABLE_ID} query={countries} platform={campaign.data?.platform} />
      {panels}
    </div>
  );
}
