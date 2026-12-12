import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../../app/api";
import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { Panel } from "../../../components/Panel";
import { Skeleton } from "../../../components/Skeleton";
import { useToast } from "../../../components/Toast";
import { useDecideRecommendation, useRequestRecommendation } from "../api";

import type { Schemas } from "../../../api/client";

interface RecommendationPanelProps {
  campaign: Schemas["CampaignDetail"];
  canRequest: boolean;
}

const VERDICT_STYLES: Record<Schemas["Verdict"], string> = {
  scale: "bg-success-soft text-success",
  hold: "bg-neutral-badge text-neutral-badge-fg",
  cut: "bg-destructive-soft text-destructive",
  refresh_creative: "bg-warning-soft text-warning",
  insufficient_evidence: "bg-neutral-badge text-neutral-badge-fg",
};

const UNAVAILABLE_STATUS = 503;

function EvidenceChips({ ids }: { ids: readonly string[] }) {
  const { t } = useTranslation("campaigns");
  return (
    <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
      {ids.map((id) => (
        <span
          key={id}
          title={t("reco.evidence", { id })}
          className="num rounded-badge bg-primary-soft px-1.5 text-caption font-medium text-primary-soft-fg"
        >
          {id}
        </span>
      ))}
    </span>
  );
}

function TextList({ title, items }: { title: string; items: readonly Schemas["EvidencedText"][] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-label text-foreground-muted">{title}</h3>
      <ul className="flex flex-col gap-1.5 text-table">
        {items.map((item) => (
          <li key={item.text_vi} className="relative pl-3.5 before:absolute before:left-0 before:content-['•']">
            {item.text_vi}
            <EvidenceChips ids={item.evidence_ids} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function VerdictBadge({ verdict }: { verdict: Schemas["Verdict"] }) {
  const { t } = useTranslation("campaigns");
  return (
    <span className={cn("inline-flex h-6 items-center rounded-badge px-2.5 text-label", VERDICT_STYLES[verdict])}>
      {t(`reco.verdict.${verdict}`)}
    </span>
  );
}

function RecommendationBody({
  recommendation,
  campaignId,
}: {
  recommendation: Schemas["Recommendation"];
  campaignId: string;
}) {
  const { t } = useTranslation("campaigns");
  const { toast } = useToast();
  const decide = useDecideRecommendation(campaignId);
  const [decided, setDecided] = useState<Schemas["RecommendationStatus"] | null>(null);
  const status = decided ?? recommendation.status;

  const submit = (next: Schemas["RecommendationDecisionStatus"]): void => {
    decide.mutate(
      { id: recommendation.id, status: next },
      {
        onSuccess: (result) => {
          setDecided(result.status);
          toast({ message: next === "accepted" ? t("reco.accepted") : t("reco.rejectedToast"), kind: "success" });
        },
        onError: () => {
          toast({ message: t("reco.decideError"), kind: "error" });
        },
      },
    );
  };

  if (recommendation.verifier_result === "rejected") {
    return <EmptyState title={t("reco.rejectedTitle")} description={t("reco.rejectedHint")} className="py-6" />;
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <VerdictBadge verdict={recommendation.verdict} />
        <span className="text-label font-normal text-foreground-muted">{t("reco.verified")}</span>
      </div>
      <TextList title={t("reco.claims")} items={recommendation.claims} />
      <TextList title={t("reco.counter")} items={recommendation.counter_evidence} />
      {recommendation.actions.length > 0 ? (
        <div>
          <h3 className="mb-1.5 text-label text-foreground-muted">{t("reco.actions")}</h3>
          <ul className="flex flex-col gap-1.5 text-table">
            {recommendation.actions.map((item) => (
              <li key={item.action} className="font-medium">
                {t(`reco.action.${item.action}`, { defaultValue: item.action })}
                <EvidenceChips ids={item.evidence_ids} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <span className="text-label font-normal text-foreground-muted">{t(`reco.status.${status}`)}</span>
        {status === "shown" ? (
          <div className="ml-auto flex gap-2">
            <Button
              variant="ghost"
              disabled={decide.isPending}
              onClick={() => {
                submit("rejected");
              }}
            >
              {t("reco.reject")}
            </Button>
            <Button
              loading={decide.isPending}
              onClick={() => {
                submit("accepted");
              }}
            >
              {t("reco.accept")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function RecommendationPanel({ campaign, canRequest }: RecommendationPanelProps) {
  const { t } = useTranslation("campaigns");
  const request = useRequestRecommendation(campaign.id);
  const evaluationId = campaign.evaluation?.id;
  const reference = campaign.latest_recommendation;

  const ask = (): void => {
    if (evaluationId !== undefined) request.mutate(evaluationId);
  };

  let body;
  if (evaluationId === undefined) {
    body = <EmptyState title={t("reco.noEvaluation")} description={t("reco.noEvaluationHint")} className="py-6" />;
  } else if (request.isPending) {
    body = (
      <div role="status" aria-busy="true" className="flex flex-col gap-2.5">
        <span className="sr-only">{t("reco.requesting")}</span>
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
    );
  } else if (request.isError) {
    const unavailable = request.error instanceof ApiError && request.error.status === UNAVAILABLE_STATUS;
    body = (
      <ErrorState
        title={unavailable ? t("reco.unavailableTitle") : t("reco.errorTitle")}
        description={unavailable ? t("reco.unavailableHint") : undefined}
        onRetry={ask}
        className="py-6"
      />
    );
  } else if (request.data) {
    body = <RecommendationBody key={request.data.id} recommendation={request.data} campaignId={campaign.id} />;
  } else if (reference) {
    body = (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label font-normal text-foreground-muted">{t("reco.savedRef")}</span>
        <VerdictBadge verdict={reference.verdict} />
        <span className="text-label font-normal text-foreground-muted">{t(`reco.status.${reference.status}`)}</span>
      </div>
    );
  } else {
    body = (
      <EmptyState
        title={t("reco.none")}
        className="py-6"
        action={
          <Button disabled={!canRequest} title={canRequest ? undefined : t("reco.noPermission")} onClick={ask}>
            <Sparkles aria-hidden="true" className="size-3.5" />
            {t("reco.request")}
          </Button>
        }
      />
    );
  }

  const canRegenerate = evaluationId !== undefined && !request.isPending && (request.data !== undefined || reference);

  return (
    <Panel
      title={t("reco.title")}
      actions={
        canRegenerate ? (
          <Button
            variant="secondary"
            disabled={!canRequest}
            title={canRequest ? undefined : t("reco.noPermission")}
            onClick={ask}
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            {t("reco.regenerate")}
          </Button>
        ) : undefined
      }
    >
      {body}
    </Panel>
  );
}
