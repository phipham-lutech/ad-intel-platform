import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";
import { PlatformTag } from "../components/PlatformTag";
import { MoreMediaButton, useShortList } from "../components/ShortList";
import { formatDateTime, formatDayRange } from "../display";

import type { Schemas } from "../../../api/client";
import type { AiAnalysis, CreativeDetail, DailyReport } from "../contract";
import type { ReactNode } from "react";

const SOURCES: readonly Schemas["AttributeSource"][] = ["manual", "enrichment", "naming", "ai"];
const SHOWN_AD_IDS = 3;

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 border-b border-border py-1.5 last:border-b-0 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <dt className="text-label text-foreground-muted">{term}</dt>
      <dd className="min-w-0 text-table">{children}</dd>
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-foreground-muted">{children}</span>;
}

interface AiAnalysisPanelProps {
  analysis: AiAnalysis | null;
  className?: string | undefined;
}

export function AiAnalysisPanel({ analysis, className }: AiAnalysisPanelProps) {
  const { t } = useTranslation("creatives");
  if (analysis === null) {
    return (
      <Panel title={t("ai.title")} headingLevel={2} className={className}>
        <p className="text-table text-foreground-muted">{t("ai.none")}</p>
      </Panel>
    );
  }
  return (
    <Panel
      title={t("ai.title")}
      headingLevel={2}
      className={className}
      actions={
        <span className="inline-flex items-center gap-1.5 text-label font-normal text-foreground-muted">
          <Sparkles aria-hidden="true" className="size-3.5" />
          {t("ai.byline", { model: analysis.model ?? "—", time: formatDateTime(analysis.analyzed_at) ?? "" })}
        </span>
      }
    >
      {analysis.summary === null ? (
        <p className="text-table text-foreground-muted">{t("ai.noSummary")}</p>
      ) : (
        <p className="max-w-[72ch] text-body">{analysis.summary}</p>
      )}
      <details className="mt-3 text-table">
        <summary className="cursor-pointer text-label text-foreground-muted hover:text-foreground">
          {t("ai.raw")}
        </summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded-badge bg-surface-muted p-3 font-mono text-caption">
          {JSON.stringify(analysis.raw, null, 2)}
        </pre>
      </details>
    </Panel>
  );
}

const countBySource = (attributes: readonly Schemas["AttributeValue"][]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const item of attributes) counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
  return counts;
};

interface ProvenanceProps {
  creative: CreativeDetail;
  freshness: DailyReport["freshness"] | undefined;
  mediaLimit?: number | undefined;
  className?: string | undefined;
}

export function ProvenancePanel({ creative, freshness, mediaLimit, className }: ProvenanceProps) {
  const { t } = useTranslation("creatives");
  const counts = countBySource(creative.attributes);
  const media = useShortList(creative.platform_media, mediaLimit);
  const deliverySync = freshness?.delivery_synced_at ?? creative.last_synced_at;
  const cohortSync = freshness?.cohort_synced_at ?? null;
  const shownAds = creative.ads.slice(0, SHOWN_AD_IDS);
  const dates = formatDayRange(creative.first_delivery_date, creative.last_delivery_date);
  const time = (iso: string | null): ReactNode =>
    iso === null ? <PendingValue value={null} /> : <span className="num !text-left">{formatDateTime(iso)}</span>;
  return (
    <Panel title={t("provenance.title")} headingLevel={2} className={className}>
      <dl>
        <Row term={t("provenance.delivery")}>
          <span className="inline-flex flex-wrap items-center gap-x-2">
            {creative.platforms.map((platform) => (
              <PlatformTag key={platform} platform={platform} />
            ))}
            <Muted>{t("provenance.syncedAt")}</Muted>
            {time(deliverySync)}
          </span>
        </Row>
        <Row term={t("provenance.window")}>
          {dates === null ? <Muted>{t("list.noDelivery")}</Muted> : <span className="num !text-left">{dates}</span>}
        </Row>
        <Row term={t("provenance.cohort")}>
          {cohortSync === null ? <Muted>{t("provenance.cohortMissing")}</Muted> : time(cohortSync)}
        </Row>
        <Row term={t("provenance.adIds")}>
          {shownAds.length === 0 ? (
            <Muted>{t("ads.empty")}</Muted>
          ) : (
            <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
              {shownAds.map((ad) => (
                <span key={ad.id} className="num !text-left font-normal">
                  {ad.external_id}
                </span>
              ))}
              {creative.ads.length > SHOWN_AD_IDS ? (
                <Muted>{t("provenance.moreAds", { count: creative.ads.length - SHOWN_AD_IDS })}</Muted>
              ) : null}
            </span>
          )}
        </Row>
        <Row term={t("provenance.media")}>
          <ul className="flex flex-col gap-1">
            {media.shown.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-2">
                <span className="num !text-left font-normal">{item.external_ref}</span>
                <Muted>
                  {t("provenance.mediaLink", {
                    source: t(`media.linkSource.${item.link_source}`),
                    value: Number(item.link_confidence).toFixed(2),
                  })}
                </Muted>
              </li>
            ))}
          </ul>
          {media.extra === 0 ? null : (
            <div className="mt-1 -ml-2">
              <MoreMediaButton
                extra={media.extra}
                expanded={media.expanded}
                onToggle={() => {
                  media.setExpanded(!media.expanded);
                }}
              />
            </div>
          )}
        </Row>
        <Row term={t("provenance.attributes")}>
          {creative.attributes.length === 0 ? (
            <Muted>{t("list.noAttributes")}</Muted>
          ) : (
            <span className="inline-flex flex-wrap gap-x-3">
              {SOURCES.filter((source) => counts.has(source)).map((source) => (
                <span key={source}>
                  <span className="num !text-left">{counts.get(source)}</span> <Muted>{t(`source.${source}`)}</Muted>
                </span>
              ))}
            </span>
          )}
        </Row>
        <Row term={t("provenance.ai")}>
          {creative.ai_analysis === null ? (
            <Muted>{t("ai.none")}</Muted>
          ) : (
            <span>
              {creative.ai_analysis.model ?? "—"} <Muted>·</Muted> {time(creative.ai_analysis.analyzed_at)}
            </span>
          )}
        </Row>
      </dl>
    </Panel>
  );
}
