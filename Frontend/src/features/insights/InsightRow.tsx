import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";

import { attributeLabel, scopeLabel, statementText } from "./labels";
import { formatDay, insightSubject } from "./model";

import type { Insight } from "./model";

interface InsightRowProps {
  insight: Insight;
  appNames: ReadonlyMap<string, string>;
  canReview: boolean;
  pending: boolean;
  onOpen: (insight: Insight) => void;
  onConfirm: (insight: Insight) => void;
  onRetire: (insight: Insight) => void;
}

export function InsightRow({ insight, appNames, canReview, pending, onOpen, onConfirm, onRetire }: InsightRowProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("components");
  const subject = insightSubject(insight);
  const scope = scopeLabel(t, tc, insight.scope, appNames);
  const subjectName = subject ? `${attributeLabel(t, subject.attribute)} = ${subject.value}` : insight.statement_code;
  const reviewedAt = insight.reviewed_at === null ? null : formatDay(insight.reviewed_at);

  return (
    <li className="flex flex-wrap items-start gap-x-6 gap-y-2.5 border-b border-border px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 basis-80">
        <p className="text-body text-foreground">{statementText(t, insight)}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label font-normal text-foreground-muted">
          {subject ? (
            <span className="inline-flex h-[22px] items-center rounded-badge bg-primary-soft px-2 text-label text-primary-soft-fg">
              {subjectName}
            </span>
          ) : null}
          <span>{scope.join(" · ")}</span>
          <span aria-hidden="true">·</span>
          <span>{t("queue.createdAt", { date: formatDay(insight.created_at) })}</span>
          {reviewedAt === null ? null : <span>{t("queue.reviewedAt", { date: reviewedAt })}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {subject && subject.lift !== "" ? (
          <div className="flex flex-col items-end leading-tight">
            <span className="num text-section">{subject.lift}</span>
            <span className="text-caption text-foreground-muted">{t("queue.lift")}</span>
          </div>
        ) : null}
        <Button
          variant="ghost"
          aria-label={t("queue.evidenceFor", { subject: subjectName })}
          onClick={() => {
            onOpen(insight);
          }}
        >
          {t("queue.evidence")}
        </Button>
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
              {t("action.confirm")}
            </Button>
          </>
        ) : null}
        {canReview && insight.status === "confirmed" ? (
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
    </li>
  );
}
