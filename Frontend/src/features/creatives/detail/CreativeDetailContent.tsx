import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { LabelBadge } from "../../../components/LabelBadge";
import { Panel } from "../../../components/Panel";
import { Skeleton } from "../../../components/Skeleton";
import { pickDetailScope } from "../../attribute-intel/model";
import { useCreativeDaily } from "../api";
import { AttributePanel } from "../components/AttributePanel";
import { PlatformList } from "../components/CreativeColumns";
import { CreativeThumb } from "../components/CreativeThumb";
import { EvaluationPanel } from "../components/EvaluationPanel";
import { MediaPanel } from "../components/MediaPanel";
import { DRAWER_MEDIA_LIMIT } from "../components/ShortList";
import { formatDateTime, formatDayRange } from "../display";
import { useCreativePermissions } from "../permissions";

import { DailyChart } from "./DailyChart";
import { AiAnalysisPanel, ProvenancePanel } from "./EvidencePanels";
import { MetricStrip, MetricStripSkeleton } from "./MetricStrip";
import { CampaignsPanel } from "./RelatedTables";

import type { DateWindow, FilterState } from "../../../components/filters";
import type { CreativeDetail } from "../contract";
import type { TFunction } from "i18next";

// The first screen of the full page is three columns of two rows: Preview | Attributes | KPIs and the daily chart on
// top, then Platform Media and AI analysis | Evaluation | provenance. Each column is a subgrid of the same two rows, so
// panels side by side share their top and bottom edges. Narrower, the media column sits beside the KPIs and the
// attributes run the full width below both; narrower still, everything stacks.
const FIRST_SCREEN = cn(
  "grid gap-x-7 gap-y-7 @3xl:grid-cols-[17rem_minmax(0,1fr)]",
  "@7xl:grid-cols-[17rem_minmax(0,1fr)_minmax(0,1fr)]",
);
const ATTRIBUTE_COLUMN = "@3xl:col-span-2 @7xl:col-span-1";
const ROW_ALIGNED = "@7xl:row-span-2 @7xl:grid @7xl:grid-rows-subgrid";
const LAST_PANEL = "flex-1";
const COLUMN = "flex min-w-0 flex-col gap-7";

// The drawer reads top to bottom: the figures, then what the Creative is made of, then the daily chart. Evaluation and
// provenance follow at the full width.
const DRAWER_SCREEN = "grid gap-7 @3xl:grid-cols-[17rem_minmax(0,1fr)]";

export type CreativeDetailLayout = "page" | "drawer";

function PreviewPanel({ creative }: { creative: CreativeDetail }) {
  const { t } = useTranslation("creatives");
  return (
    <Panel title={t("detail.preview")} headingLevel={2}>
      <div className="mx-auto max-w-64 @3xl:max-w-none">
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
              "mt-2 inline-flex h-control w-full items-center justify-center gap-1.5 rounded-control border border-border-strong",
              "bg-surface px-3 text-table font-medium text-foreground hover:border-border-hover",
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

function DrawerSkeleton() {
  return (
    <div className={DRAWER_SCREEN}>
      <div className={COLUMN}>
        <Skeleton className="mx-auto aspect-square w-full max-w-64 @3xl:max-w-none" />
        <Skeleton className="h-72 w-full" />
      </div>
      <div className={COLUMN}>
        <MetricStripSkeleton />
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className={FIRST_SCREEN}>
      <div className={cn(COLUMN, ROW_ALIGNED)}>
        <Skeleton className="mx-auto aspect-square w-full max-w-64 @3xl:max-w-none" />
        <Skeleton className="h-32 w-full" />
      </div>
      <div className={cn(COLUMN, ROW_ALIGNED, "@7xl:order-last")}>
        <div className={COLUMN}>
          <MetricStripSkeleton />
          <Skeleton className="h-72 w-full" />
        </div>
        <Skeleton className="h-56 w-full" />
      </div>
      <div className={cn(COLUMN, ATTRIBUTE_COLUMN, ROW_ALIGNED)}>
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </div>
  );
}

export function CreativeDetailSkeleton({ layout }: { layout: CreativeDetailLayout }) {
  const { t: tc } = useTranslation("common");
  return (
    <div className="@container" aria-busy="true">
      <span role="status" className="sr-only">
        {tc("state.loading")}
      </span>
      {layout === "drawer" ? <DrawerSkeleton /> : <PageSkeleton />}
    </div>
  );
}

const evaluationReason = (t: TFunction<"creatives">, creative: CreativeDetail): string => {
  if (Number(creative.delivery.spend) === 0) return t("evaluations.reasonNoSpend");
  if (creative.delivery.installs.pending) return t("evaluations.reasonNoCohort");
  return t("evaluations.emptyHint");
};

export function creativeMeta(t: TFunction<"creatives">, creative: CreativeDetail) {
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

interface CreativeDetailContentProps {
  creative: CreativeDetail;
  filters: FilterState;
  range: DateWindow;
  layout: CreativeDetailLayout;
}

export function CreativeDetailContent({ creative, filters, range, layout }: CreativeDetailContentProps) {
  const { t } = useTranslation("creatives");
  const daily = useCreativeDaily(creative.id, range);
  const { canEdit, canMerge } = useCreativePermissions();

  let dailyStatus: "loading" | "error" | "ready" = "ready";
  if (daily.isError) dailyStatus = "error";
  else if (daily.data === undefined) dailyStatus = "loading";

  const mediaLimit = layout === "drawer" ? DRAWER_MEDIA_LIMIT : undefined;
  const preview = <PreviewPanel creative={creative} />;
  const media = (
    <MediaPanel creativeId={creative.id} media={creative.platform_media} canSplit={canMerge} limit={mediaLimit} />
  );
  const analysis = <AiAnalysisPanel analysis={creative.ai_analysis} className={LAST_PANEL} />;
  const metrics = (
    <MetricStrip
      figures={creative.delivery}
      kind={creative.kind}
      crossPlatform={creative.kind === "video" && creative.platforms.length > 1}
      hookByPlatform={creative.hook_rate_by_platform}
    />
  );
  const chart = (
    <DailyChart
      report={daily.data}
      crossPlatform={creative.platforms.length > 1}
      status={dailyStatus}
      onRetry={() => void daily.refetch()}
      className={LAST_PANEL}
    />
  );
  const attributes = (
    <AttributePanel
      creativeId={creative.id}
      attributes={creative.attributes}
      canEdit={canEdit}
      scope={pickDetailScope({
        filterApp: filters.app,
        filterOs: filters.os,
        campaigns: creative.campaigns,
      })}
      window={range}
    />
  );
  const evaluation = (
    <EvaluationPanel
      evaluations={creative.evaluations}
      emptyReason={evaluationReason(t, creative)}
      className={LAST_PANEL}
    />
  );
  const provenance = (
    <ProvenancePanel
      creative={creative}
      freshness={daily.data?.freshness}
      mediaLimit={mediaLimit}
      className={LAST_PANEL}
    />
  );
  const campaigns = <CampaignsPanel campaigns={creative.campaigns} ads={creative.ads} />;

  if (layout === "drawer") {
    return (
      <div className={cn(COLUMN, "@container")}>
        <div className={DRAWER_SCREEN}>
          <aside aria-label={t("detail.mediaColumn")} className={COLUMN}>
            {preview}
            {media}
            {analysis}
          </aside>
          <div className={COLUMN}>
            {metrics}
            {attributes}
            {chart}
          </div>
        </div>
        {evaluation}
        {provenance}
        {campaigns}
      </div>
    );
  }

  return (
    <div className={cn(COLUMN, "@container")}>
      <div className={FIRST_SCREEN}>
        <aside aria-label={t("detail.mediaColumn")} className={cn(COLUMN, ROW_ALIGNED)}>
          {preview}
          <div className={COLUMN}>
            {media}
            {analysis}
          </div>
        </aside>
        <div className={cn(COLUMN, ROW_ALIGNED, "@7xl:order-last")}>
          <div className={COLUMN}>
            {metrics}
            {chart}
          </div>
          {provenance}
        </div>
        <div className={cn(COLUMN, ATTRIBUTE_COLUMN, ROW_ALIGNED)}>
          {attributes}
          {evaluation}
        </div>
      </div>
      {campaigns}
    </div>
  );
}
