import { useTranslation } from "react-i18next";

import { toGateResults, toScore } from "../../../app/adapters";
import { LabelBadge } from "../../../components/LabelBadge";
import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";

import type { Schemas } from "../../../api/client";
import type { ReactNode } from "react";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-foreground-muted">{label}</dt>
      <dd className="mt-0.5 text-table font-medium">{children}</dd>
    </div>
  );
}

const round = (value: string | null): number | null => (value === null ? null : Math.round(Number(value)));

export function EvaluationStrip({ campaign }: { campaign: Schemas["CampaignDetail"] }) {
  const { t } = useTranslation("campaigns");
  const { t: tx } = useTranslation("components");
  const evaluation = campaign.evaluation;
  const gates = toGateResults(evaluation?.gates ?? campaign.gates);
  const passed = gates.filter((gate) => gate.status === "pass").length;
  const failed = gates.filter((gate) => gate.status !== "pass").map((gate) => tx(`gate.${gate.key}`));
  const recommendation = campaign.latest_recommendation;
  const score = evaluation === null ? null : toScore(evaluation.score);

  return (
    <Panel title={t("drawer.evaluation.title")} headingLevel={3}>
      {evaluation === null ? (
        <p data-testid="evaluation-missing" className="text-table text-foreground-muted">
          {failed.length > 0
            ? t("drawer.evaluation.noneBecause", { gates: failed.join(", ") })
            : t("drawer.evaluation.noneWaiting")}
        </p>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl:grid-cols-5 [&:not(:first-child)]:mt-3">
        <Fact label={t("drawer.evaluation.label")}>
          {campaign.label === null ? (
            <PendingValue value={null} />
          ) : (
            <LabelBadge label={campaign.label} platformOnly={campaign.platform_only} />
          )}
        </Fact>
        <Fact label={t("drawer.evaluation.score")}>
          <span className="num !text-left">
            <PendingValue value={score === null ? null : Math.round(score)} reason={tx("score.pendingReason")} />
            {score === null ? null : (
              <span className="ml-1 font-normal text-foreground-muted">{t("detail.scoreOutOf")}</span>
            )}
          </span>
        </Fact>
        <Fact label={t("drawer.evaluation.trust")}>
          <span className="num !text-left">
            <PendingValue value={round(evaluation?.data_trust ?? null)} reason={tx("trust.pendingReason")} />
          </span>
        </Fact>
        <Fact label={t("drawer.evaluation.gates")}>
          <span className="num !text-left">{t("drawer.evaluation.gatesPassed", { passed, total: gates.length })}</span>
        </Fact>
        <Fact label={t("drawer.evaluation.recommendation")}>
          {recommendation === null ? (
            <span className="font-normal text-foreground-muted">{t("drawer.evaluation.noRecommendation")}</span>
          ) : (
            <span>
              {t(`reco.verdict.${recommendation.verdict}`)}
              <span className="ml-1.5 font-normal text-foreground-muted">
                {t(`reco.status.${recommendation.status}`)}
              </span>
            </span>
          )}
        </Fact>
      </dl>
    </Panel>
  );
}
