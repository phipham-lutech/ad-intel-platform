import { useTranslation } from "react-i18next";

import { toScore } from "../../../app/adapters";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";
import { Tooltip } from "../../../components/Tooltip";

import type { Schemas } from "../../../api/client";

interface ScorePanelProps {
  evaluation: Schemas["EvaluationSummary"] | null;
}

function ComponentRow({ item }: { item: Schemas["ScoreComponent"] }) {
  const { t } = useTranslation("campaigns");
  const percentile = item.percentile === null ? null : Math.round(Number(item.percentile));
  return (
    <li className="grid grid-cols-[96px_1fr_36px_28px] items-center gap-2.5 py-1.5 text-table">
      <Tooltip content={t("detail.percentileTip")}>
        <span tabIndex={0} className="cursor-help font-medium">
          {t(`score.${item.component}`)}
        </span>
      </Tooltip>
      <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <span className="block h-full bg-primary" style={{ width: `${String(percentile ?? 0)}%` }} />
      </span>
      <span className="num text-right text-label font-normal text-foreground-muted">
        {t("detail.weight", { weight: Number(item.weight).toFixed(2) })}
      </span>
      <span className="num text-right font-medium">
        <PendingValue value={percentile} />
      </span>
    </li>
  );
}

export function ScorePanel({ evaluation }: ScorePanelProps) {
  const { t } = useTranslation("campaigns");
  const score = evaluation === null ? null : toScore(evaluation.score);
  return (
    <Panel
      title={t("detail.scoreTitle")}
      actions={
        evaluation ? (
          <span className="num text-label font-normal text-foreground-muted">
            {t("detail.scorePeer", { count: evaluation.peer_size })}
          </span>
        ) : undefined
      }
    >
      {evaluation === null ? (
        <EmptyState title={t("detail.scoreEmpty")} className="py-6" />
      ) : (
        <>
          <p className="num flex items-baseline gap-1.5">
            <span className="text-kpi">
              <PendingValue value={score === null ? null : Math.round(score)} />
            </span>
            <span className="text-label font-normal text-foreground-muted">{t("detail.scoreOutOf")}</span>
          </p>
          <ul className="mt-2">
            {evaluation.score_breakdown.map((item) => (
              <ComponentRow key={item.component} item={item} />
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
