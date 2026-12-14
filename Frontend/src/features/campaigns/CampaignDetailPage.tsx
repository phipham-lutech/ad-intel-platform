import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { toScore } from "../../app/adapters";
import { ApiError, useMe } from "../../app/api";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { formatUsd } from "../../components/format";
import { KpiStrip } from "../../components/KpiStrip";
import { LabelBadge } from "../../components/LabelBadge";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";

import { useCampaign } from "./api";
import { CohortPanel } from "./detail/CohortPanel";
import { CreativesPanel } from "./detail/CreativesPanel";
import { GatesPanel } from "./detail/GatesPanel";
import { RecommendationPanel } from "./detail/RecommendationPanel";
import { ScorePanel } from "./detail/ScorePanel";
import { VelocityPanel } from "./detail/VelocityPanel";
import { PlatformTag, percentMetric, useOsName, usdMetric } from "./display";

import type { Schemas } from "../../api/client";
import type { KpiItem } from "../../components/KpiStrip";
import type { TFunction } from "i18next";

const NOT_FOUND_STATUS = 404;
const REQUEST_PERMISSION = "campaigns.request_recommendation";

const buildKpis = (
  campaign: Schemas["CampaignDetail"],
  t: TFunction<"campaigns">,
  tc: TFunction<"common">,
  tx: TFunction<"components">,
): KpiItem[] => {
  const score = toScore(campaign.score);
  const evaluation = campaign.evaluation;
  return [
    { key: "spend", label: tc("metric.spend"), value: formatUsd(campaign.spend) },
    { key: "cpi", label: tc("metric.cpi"), value: usdMetric(campaign.cpi) },
    { key: "roas", label: tc("metric.roasD7"), value: percentMetric(campaign.roas_d7) },
    { key: "score", label: tx("score.label"), value: score === null ? null : String(Math.round(score)) },
    {
      key: "trust",
      label: tc("metric.dataTrust"),
      value:
        evaluation === null || evaluation.data_trust === null
          ? null
          : String(Math.round(Number(evaluation.data_trust))),
    },
    {
      key: "peer",
      label: t("detail.peer"),
      value: evaluation ? String(evaluation.peer_size) : null,
      tip: t("detail.peerTip"),
    },
  ];
};

function DetailSkeleton() {
  const { t } = useTranslation("common");
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">{t("state.loading")}</span>
      <Skeleton className="h-12 w-1/2" />
      <Skeleton className="h-20 w-full" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

export function CampaignDetailPage() {
  const { t } = useTranslation("campaigns");
  const { t: tc } = useTranslation("common");
  const { t: tx } = useTranslation("components");
  const { campaignId } = useParams({ strict: false });
  const query = useCampaign(campaignId ?? "");
  const me = useMe();
  const osName = useOsName();
  const campaign = query.data;

  const back = (
    <Link to="/campaigns" className="hover:text-foreground hover:underline">
      {t("detail.back")}
    </Link>
  );

  if (campaign === undefined) {
    if (query.isError) {
      const notFound = query.error instanceof ApiError && query.error.status === NOT_FOUND_STATUS;
      return (
        <div className="flex flex-col gap-4">
          <div className="text-label font-normal text-foreground-muted">{back}</div>
          <div className="rounded-panel border border-border bg-surface">
            {notFound ? (
              <EmptyState title={t("detail.notFoundTitle")} description={t("detail.notFoundHint")} />
            ) : (
              <ErrorState
                onRetry={() => {
                  void query.refetch();
                }}
              />
            )}
          </div>
        </div>
      );
    }
    return <DetailSkeleton />;
  }

  const canRequest = me.data?.permissions.includes(REQUEST_PERMISSION) ?? false;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={campaign.name}
        breadcrumb={<span>{back}</span>}
        meta={[
          campaign.label === null ? null : (
            <LabelBadge key="label" label={campaign.label} platformOnly={campaign.platform_only} />
          ),
          <PlatformTag key="platform" platform={campaign.platform} />,
          campaign.app_name ?? t("detail.unmapped"),
          osName(campaign.os),
          <span key="id" className="num">
            {t("detail.externalId", { id: campaign.external_id })}
          </span>,
        ].filter((item) => item !== null)}
      />
      <KpiStrip ariaLabel={t("detail.kpiGroup")} items={buildKpis(campaign, t, tc, tx)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <GatesPanel gates={campaign.evaluation?.gates ?? campaign.gates} />
        <ScorePanel evaluation={campaign.evaluation} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <CohortPanel curve={campaign.cohort_curve} />
        <RecommendationPanel campaign={campaign} canRequest={canRequest} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <VelocityPanel velocity={campaign.velocity} />
        <CreativesPanel creatives={campaign.creatives} />
      </div>
    </div>
  );
}
