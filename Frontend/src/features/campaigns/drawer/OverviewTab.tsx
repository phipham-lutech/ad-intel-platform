import { useTranslation } from "react-i18next";

import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { Skeleton } from "../../../components/Skeleton";

import { CountryTopPanel } from "./CountryBlocks";
import { DailyChart } from "./DailyChart";
import { DeliveryStrip } from "./DeliveryStrip";
import { EvaluationStrip } from "./EvaluationStrip";
import { PrimaryKpis } from "./PrimaryKpis";
import { RevenueMix } from "./RevenueMix";
import { UncountedRevenueNote } from "./UncountedRevenueNote";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { CountryReport, DailyReport } from "../api";
import type { UseQueryResult } from "@tanstack/react-query";

interface OverviewTabProps {
  campaign: UseQueryResult<Schemas["CampaignDetail"], ApiError>;
  daily: UseQueryResult<DailyReport, ApiError>;
  countries: UseQueryResult<CountryReport, ApiError>;
  onShowAllCountries: () => void;
}

function DailySkeleton() {
  const { t } = useTranslation("common");
  return (
    <div role="status" aria-busy="true" data-testid="overview-skeleton" className="flex flex-col gap-7">
      <span className="sr-only">{t("state.loading")}</span>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-[148px] w-full rounded-panel" />
        <Skeleton className="h-[70px] w-full rounded-panel" />
      </div>
      <div className="grid gap-7 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Skeleton className="h-[360px] rounded-panel" />
        <Skeleton className="h-[360px] rounded-panel" />
      </div>
    </div>
  );
}

export function BlockError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div className="rounded-panel bg-wash">
      <ErrorState title={title} onRetry={onRetry} />
    </div>
  );
}

export function NoDelivery() {
  const { t } = useTranslation("campaigns");
  return (
    <div className="rounded-panel bg-wash">
      <EmptyState title={t("drawer.empty.title")} description={t("drawer.empty.hint")} />
    </div>
  );
}

interface DailyBlocksProps {
  daily: UseQueryResult<DailyReport, ApiError>;
  appId: string | null | undefined;
  platform: string | undefined;
}

function DailyBlocks({ daily, appId, platform }: DailyBlocksProps) {
  const { t } = useTranslation("campaigns");
  const report = daily.data;
  if (report === undefined) {
    if (!daily.isError) return <DailySkeleton />;
    return (
      <BlockError
        title={t("drawer.dailyError")}
        onRetry={() => {
          void daily.refetch();
        }}
      />
    );
  }
  if (report.days.length === 0) return <NoDelivery />;
  return (
    <>
      <div className="flex flex-col gap-3">
        <UncountedRevenueNote appId={appId} />
        <PrimaryKpis figures={report.totals} days={report.days.length} />
        <DeliveryStrip figures={report.totals} platform={platform} />
      </div>
      <div className="grid gap-7 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <DailyChart report={report} />
        <RevenueMix report={report} />
      </div>
    </>
  );
}

export function OverviewTab({ campaign, daily, countries, onShowAllCountries }: OverviewTabProps) {
  const { t } = useTranslation("campaigns");
  let evaluation = <Skeleton className="h-28 w-full rounded-panel" />;
  if (campaign.data !== undefined) evaluation = <EvaluationStrip campaign={campaign.data} />;
  else if (campaign.isError) {
    evaluation = (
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
      <DailyBlocks daily={daily} appId={campaign.data?.app_id} platform={campaign.data?.platform} />
      <CountryTopPanel query={countries} onShowAll={onShowAllCountries} />
      {evaluation}
    </div>
  );
}
