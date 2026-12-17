import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { filterWindow, parseFilters } from "../../components/filters";
import { LabelBadge } from "../../components/LabelBadge";
import { PageHeader } from "../../components/PageHeader";
import { Panel } from "../../components/Panel";
import { Skeleton } from "../../components/Skeleton";

import { useCreative, useCreativeDaily } from "./api";
import { AttributePanel } from "./components/AttributePanel";
import { PlatformList } from "./components/CreativeColumns";
import { CreativeThumb } from "./components/CreativeThumb";
import { EvaluationPanel } from "./components/EvaluationPanel";
import { MediaPanel } from "./components/MediaPanel";
import { DailyChart } from "./detail/DailyChart";
import { AiAnalysisPanel, ProvenancePanel } from "./detail/EvidencePanels";
import { MetricStrip, MetricStripSkeleton } from "./detail/MetricStrip";
import { AdsPanel, CampaignsPanel } from "./detail/RelatedTables";
import { formatDateTime, formatDayRange } from "./display";
import { errorCodeOf, errorTitle } from "./errors";
import { useCreativePermissions } from "./permissions";

import type { CreativeDetail } from "./contract";
import type { TFunction } from "i18next";

const STICKY_COLUMN = cn(
  "flex min-w-0 flex-col gap-4 lg:sticky lg:top-[calc(var(--header-height)+1rem)]",
  "lg:max-h-[calc(100vh-var(--header-height)-2rem)] lg:overflow-y-auto",
);
const LAYOUT = "grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]";
// Two columns once the main area is wide enough for the Attribute table and four KPI cells side by side.
const FIRST_SCREEN = "grid items-start gap-4 @3xl:grid-cols-2";
const COLUMN = "flex min-w-0 flex-col gap-4";

function PreviewPanel({ creative }: { creative: CreativeDetail }) {
  const { t } = useTranslation("creatives");
  return (
    <Panel title={t("detail.preview")} headingLevel={2}>
      <div className="mx-auto max-w-64 lg:max-w-none">
        <CreativeThumb src={creative.thumbnail_url} size="preview" />
        {creative.preview_url === null ? (
          <p className="mt-2 text-caption text-foreground-muted">{t("detail.noPreviewPage")}</p>
        ) : (
          <a
            href={creative.preview_url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={t("detail.openPreviewAria")}
            className={cn(
              "mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-control border border-border-strong",
              "bg-surface px-3 text-table font-medium text-foreground hover:border-foreground-subtle",
            )}
          >
            {t("detail.openPreview")}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        )}
      </div>
    </Panel>
  );
}

function DetailSkeleton() {
  const { t: tc } = useTranslation("common");
  return (
    <div className={LAYOUT} aria-busy="true">
      <span role="status" className="sr-only">
        {tc("state.loading")}
      </span>
      <div className={COLUMN}>
        <Skeleton className="mx-auto aspect-square w-full max-w-64 lg:max-w-none" />
        <Skeleton className="h-32 w-full" />
      </div>
      <div className="@container min-w-0">
        <div className={FIRST_SCREEN}>
          <div className={COLUMN}>
            <Skeleton className="h-96 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
          <div className={COLUMN}>
            <MetricStripSkeleton />
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-56 w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

const evaluationReason = (t: TFunction<"creatives">, creative: CreativeDetail): string => {
  if (Number(creative.delivery.spend) === 0) return t("evaluations.reasonNoSpend");
  if (creative.delivery.installs.pending) return t("evaluations.reasonNoCohort");
  return t("evaluations.emptyHint");
};

function headerMeta(t: TFunction<"creatives">, creative: CreativeDetail) {
  const dates = formatDayRange(creative.first_delivery_date, creative.last_delivery_date);
  const synced = creative.last_synced_at === null ? null : formatDateTime(creative.last_synced_at);
  return [
    creative.label === null ? (
      t("list.noLabel")
    ) : (
      <LabelBadge key="label" label={creative.label} platformOnly={creative.platform_only} />
    ),
    t(`kind.${creative.kind}`),
    <PlatformList key="platforms" platforms={creative.platforms} />,
    dates === null ? (
      t("list.noDelivery")
    ) : (
      <span key="dates" className="num">
        {t("detail.ran", { window: dates })}
      </span>
    ),
    synced === null ? null : (
      <span key="synced" className="num">
        {t("detail.synced", { time: synced })}
      </span>
    ),
  ];
}

export function CreativeDetailPage() {
  const { t } = useTranslation("creatives");
  const { creativeId } = useParams({ strict: false });
  const search: Record<string, unknown> = useSearch({ strict: false });
  const range = filterWindow(parseFilters(search));
  const id = creativeId ?? "";
  const query = useCreative(id, range);
  const daily = useCreativeDaily(id, range);
  const { canEdit, canMerge } = useCreativePermissions();
  const creative = query.data;

  const back = (
    <Link
      to="/creatives"
      search={(previous) => previous}
      aria-label={t("detail.backAria")}
      className="inline-flex items-center gap-1 hover:text-foreground"
    >
      <ChevronLeft aria-hidden="true" className="size-3.5" />
      {t("detail.back")}
    </Link>
  );

  if (query.isError) {
    const notFound = errorCodeOf(query.error) === "NOT_FOUND";
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={t(notFound ? "detail.notFound" : "page.title")} breadcrumb={back} />
        {notFound ? (
          <EmptyState title={t("detail.notFound")} description={t("detail.notFoundHint")} />
        ) : (
          <ErrorState
            title={errorTitle(t, query.error)}
            code={errorCodeOf(query.error)}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    );
  }

  let dailyStatus: "loading" | "error" | "ready" = "ready";
  if (daily.isError) dailyStatus = "error";
  else if (daily.data === undefined) dailyStatus = "loading";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={creative?.display_name ?? t("page.title")}
        breadcrumb={back}
        meta={creative ? headerMeta(t, creative) : undefined}
      />
      {creative ? (
        <div className={LAYOUT}>
          <aside aria-label={t("detail.mediaColumn")} className={STICKY_COLUMN}>
            <PreviewPanel creative={creative} />
            <MediaPanel creativeId={creative.id} media={creative.platform_media} canSplit={canMerge} />
            <AiAnalysisPanel analysis={creative.ai_analysis} />
          </aside>
          <div className={cn(COLUMN, "@container")}>
            <div className={FIRST_SCREEN}>
              <div className={COLUMN}>
                <AttributePanel creativeId={creative.id} attributes={creative.attributes} canEdit={canEdit} />
                <EvaluationPanel evaluations={creative.evaluations} emptyReason={evaluationReason(t, creative)} />
              </div>
              <div className={COLUMN}>
                <MetricStrip
                  figures={creative.delivery}
                  kind={creative.kind}
                  crossPlatform={creative.kind === "video" && creative.platforms.length > 1}
                  hookByPlatform={creative.hook_rate_by_platform}
                />
                <DailyChart
                  report={daily.data}
                  crossPlatform={creative.platforms.length > 1}
                  status={dailyStatus}
                  onRetry={() => void daily.refetch()}
                />
                <ProvenancePanel creative={creative} freshness={daily.data?.freshness} />
              </div>
            </div>
            <CampaignsPanel campaigns={creative.campaigns} />
            <AdsPanel ads={creative.ads} />
          </div>
        </div>
      ) : (
        <DetailSkeleton />
      )}
    </div>
  );
}
