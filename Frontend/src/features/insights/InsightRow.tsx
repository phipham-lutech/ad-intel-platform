import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { formatPercent } from "../../components/format";
import { Skeleton } from "../../components/Skeleton";

import { attributeLabel, scopeLabel, statementText } from "./labels";
import { LiftCiBar } from "./LiftCiBar";
import { formatDay, formatLift, insightSubject } from "./model";

import type { Insight, LiftRow } from "./model";

interface InsightRowProps {
  insight: Insight;
  evidence: LiftRow | null;
  evidenceLoading: boolean;
  scaleMax: number;
  appNames: ReadonlyMap<string, string>;
  canReview: boolean;
  pending: boolean;
  onOpen: (insight: Insight) => void;
  onConfirm: (insight: Insight) => void;
  onRetire: (insight: Insight) => void;
}

const CHIP_CLASS =
  "inline-flex h-[22px] items-center rounded-badge bg-neutral-badge px-2 text-label text-neutral-badge-fg";

const ROW_CLASS = "grid gap-x-6 gap-y-4 px-3 py-5 md:grid-cols-[minmax(0,1fr)_240px] md:items-start xl:gap-x-9";
const TWO_COLUMNS = "lg:grid-cols-[minmax(0,1fr)_260px] xl:grid-cols-[minmax(0,1fr)_320px]";
const THREE_COLUMNS = "lg:grid-cols-[minmax(0,1fr)_260px_208px] xl:grid-cols-[minmax(0,1fr)_320px_208px]";

interface LiftSummaryProps {
  lift: string;
  evidence: LiftRow | null;
  loading: boolean;
  scaleMax: number;
}

function LiftSummary({ lift, evidence, loading, scaleMax }: LiftSummaryProps) {
  const { t } = useTranslation("insights");
  const shown = evidence?.lift ?? lift;
  if (shown === "") return <div />;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-label font-normal text-foreground-muted">{t("queue.lift")}</span>
        <span className="num text-section">{formatLift(shown)}</span>
      </div>
      {evidence ? (
        <>
          <LiftCiBar row={evidence} scaleMax={scaleMax} labelled className="mt-1 block w-full" />
          <p className="mt-1.5 text-label font-normal text-foreground-muted">
            {t("queue.winRate", {
              with: formatPercent(evidence.win_rate_with),
              withN: evidence.with_n,
              without: formatPercent(evidence.win_rate_without),
              withoutN: evidence.without_n,
            })}
          </p>
        </>
      ) : null}
      {evidence === null && loading ? <Skeleton className="mt-2.5 h-2 w-full" /> : null}
    </div>
  );
}

export function InsightRow({
  insight,
  evidence,
  evidenceLoading,
  scaleMax,
  appNames,
  canReview,
  pending,
  onOpen,
  onConfirm,
  onRetire,
}: InsightRowProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("components");
  const subject = insightSubject(insight);
  const subjectName = subject ? `${attributeLabel(t, subject.attribute)} = ${subject.value}` : insight.statement_code;
  const chips = [...(subject ? [subjectName] : []), ...scopeLabel(t, tc, insight.scope, appNames)];
  const reviewedAt = insight.reviewed_at === null ? null : formatDay(insight.reviewed_at);
  const confirmed = insight.status === "confirmed";
  // Without a status or an action to show, the Lift bar takes the right edge instead of an empty column.
  const hasSide = confirmed || (canReview && insight.status === "proposed");

  return (
    <li className={cn(ROW_CLASS, hasSide ? THREE_COLUMNS : TWO_COLUMNS)}>
      <div className="min-w-0">
        <p className="text-body font-semibold text-foreground">{statementText(t, insight)}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <span key={chip} className={CHIP_CLASS}>
              {chip}
            </span>
          ))}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-label font-normal text-foreground-muted">
          <span>{t("queue.createdAt", { date: formatDay(insight.created_at) })}</span>
          {reviewedAt === null ? null : <span>{t("queue.reviewedAt", { date: reviewedAt })}</span>}
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            aria-label={t("queue.evidenceFor", { subject: subjectName })}
            onClick={() => {
              onOpen(insight);
            }}
          >
            {t("queue.evidence")}
          </Button>
        </div>
      </div>
      <LiftSummary lift={subject?.lift ?? ""} evidence={evidence} loading={evidenceLoading} scaleMax={scaleMax} />
      {hasSide ? (
        <div className="flex flex-wrap items-center gap-2 md:col-span-2 lg:col-span-1 lg:justify-end">
          {confirmed ? (
            <span className="inline-flex h-[22px] items-center gap-1 rounded-badge bg-success-soft px-2 text-label text-success">
              <Check aria-hidden="true" className="size-3.5" />
              {t("queue.status.confirmed")}
            </span>
          ) : null}
          {canReview && insight.status === "proposed" ? (
            <>
              <Button
                variant="secondary"
                disabled={pending}
                aria-label={t("action.dismissFor", { subject: subjectName })}
                onClick={() => {
                  onRetire(insight);
                }}
              >
                {t("action.dismiss")}
              </Button>
              <Button
                loading={pending}
                aria-label={t("action.confirmFor", { subject: subjectName })}
                onClick={() => {
                  onConfirm(insight);
                }}
              >
                <Check aria-hidden="true" className="size-4" />
                {t("action.confirm")}
              </Button>
            </>
          ) : null}
          {canReview && confirmed ? (
            <Button
              variant="secondary"
              disabled={pending}
              aria-label={t("action.retireFor", { subject: subjectName })}
              onClick={() => {
                onRetire(insight);
              }}
            >
              {t("action.retire")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
