import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";

import { metricValue } from "../../app/adapters";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { formatUsd } from "../../components/format";
import { LabelBadge } from "../../components/LabelBadge";
import { PageHeader } from "../../components/PageHeader";
import { Panel } from "../../components/Panel";
import { PendingValue } from "../../components/PendingValue";
import { ScoreBar } from "../../components/ScoreBar";
import { Skeleton } from "../../components/Skeleton";

import { useCreative } from "./api";
import { AttributePanel } from "./components/AttributePanel";
import { formatHookRate, PlatformList } from "./components/CreativeColumns";
import { CreativeThumb } from "./components/CreativeThumb";
import { EvaluationPanel } from "./components/EvaluationPanel";
import { MediaPanel } from "./components/MediaPanel";
import { errorCodeOf, errorTitle } from "./errors";
import { useCreativePermissions } from "./permissions";

import type { Schemas } from "../../api/client";
import type { ReactNode } from "react";

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
      <dt className="text-label font-normal text-foreground-muted">{label}</dt>
      <dd className="num text-table">{children}</dd>
    </div>
  );
}

function PreviewPanel({ creative }: { creative: Schemas["CreativeDetail"] }) {
  const { t } = useTranslation("creatives");
  const single = creative.platforms.length === 1;
  return (
    <Panel title={t("detail.preview")} headingLevel={2}>
      <div className="mx-auto max-w-56">
        {creative.preview_url !== null && creative.kind === "video" ? (
          <video
            src={creative.preview_url}
            poster={creative.thumbnail_url ?? undefined}
            controls
            preload="none"
            aria-label={t("detail.videoPreview")}
            className="aspect-square w-full rounded-badge bg-surface-muted object-contain"
          />
        ) : (
          <CreativeThumb src={creative.thumbnail_url} size="fill" />
        )}
      </div>
      {creative.preview_url !== null && creative.kind !== "video" ? (
        <a
          href={creative.preview_url}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-2 inline-flex text-table text-primary hover:underline"
        >
          {t("detail.openPreview")}
        </a>
      ) : null}
      <dl className="mt-3">
        <Stat label={t("columns.spend")}>{formatUsd(creative.spend)}</Stat>
        <Stat label={t("columns.ipm")}>
          <PendingValue value={metricValue(creative.ipm)} format={(v) => Number(v).toFixed(2)} />
        </Stat>
        <Stat label={t("columns.hookRate")}>
          <PendingValue
            value={single ? metricValue(creative.hook_rate) : null}
            format={formatHookRate}
            reason={single ? undefined : t("detail.hookRateCrossPlatform")}
          />
        </Stat>
        <Stat label={t("columns.score")}>
          <ScoreBar score={creative.score === null ? null : Number(creative.score)} />
        </Stat>
      </dl>
    </Panel>
  );
}

function DetailSkeleton() {
  const { t: tc } = useTranslation("common");
  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]" aria-busy="true">
      <span role="status" className="sr-only">
        {tc("state.loading")}
      </span>
      <Skeleton className="h-80 w-full" />
      <div className="flex flex-col gap-4">
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    </div>
  );
}

export function CreativeDetailPage() {
  const { t } = useTranslation("creatives");
  const { creativeId } = useParams({ strict: false });
  const query = useCreative(creativeId ?? "");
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

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={creative?.display_name ?? t("page.title")}
        breadcrumb={back}
        meta={
          creative
            ? [
                creative.label === null ? null : (
                  <LabelBadge key="label" label={creative.label} platformOnly={creative.platform_only} />
                ),
                t(`kind.${creative.kind}`),
                <PlatformList key="platforms" platforms={creative.platforms} />,
              ]
            : undefined
        }
      />
      {creative ? (
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <PreviewPanel creative={creative} />
          <div className="flex min-w-0 flex-col gap-4">
            <AttributePanel creativeId={creative.id} attributes={creative.attributes} canEdit={canEdit} />
            <MediaPanel creativeId={creative.id} media={creative.platform_media} canSplit={canMerge} />
            <EvaluationPanel evaluations={creative.evaluations} />
          </div>
        </div>
      ) : (
        <DetailSkeleton />
      )}
    </div>
  );
}
