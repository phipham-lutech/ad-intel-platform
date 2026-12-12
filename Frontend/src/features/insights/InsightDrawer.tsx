import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { Drawer } from "../../components/Drawer";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { formatPercent } from "../../components/format";
import { Skeleton } from "../../components/Skeleton";

import { useLiftEvidence } from "./api";
import { attributeLabel, scopeLabel, statementText } from "./labels";
import { LiftCiBar } from "./LiftCiBar";
import { ciScaleMax, formatDay, formatLift, insightSubject } from "./model";

import type { Insight, LiftRow } from "./model";

interface InsightDrawerProps {
  insight: Insight | null;
  appNames: ReadonlyMap<string, string>;
  canReview: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: (insight: Insight) => void;
  onRetire: (insight: Insight) => void;
}

function EvidenceRow({ row, scaleMax }: { row: LiftRow; scaleMax: number }) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("components");
  return (
    <li className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-table font-medium">{`${attributeLabel(t, row.attribute)} = ${row.value}`}</span>
        <span className="inline-flex h-5 items-center rounded-badge bg-neutral-badge px-1.5 text-caption font-medium text-neutral-badge-fg">
          {t(`lift.basis.${row.basis}`)}
        </span>
        <span className="num ml-auto text-section">{formatLift(row.lift)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <LiftCiBar row={row} scaleMax={scaleMax} />
        <span className="num text-label text-foreground-muted">{`${formatLift(row.ci_low)}–${formatLift(row.ci_high)}`}</span>
      </div>
      <p className="text-caption text-foreground-muted">
        {t("drawer.winRate", {
          with: formatPercent(row.win_rate_with),
          without: formatPercent(row.win_rate_without),
        })}
        {" · "}
        {t("drawer.sample", { withN: row.with_n, withoutN: row.without_n })}
        {" · "}
        {`${row.cohort_age.toUpperCase()} · ${tc(`filters.${row.platform}`, { defaultValue: row.platform })}`}
      </p>
    </li>
  );
}

function EvidenceList({ insight }: { insight: Insight }) {
  const { t } = useTranslation("insights");
  const evidence = useLiftEvidence({
    appId: insight.scope.app_id,
    os: insight.scope.os,
    platform: insight.scope.platform,
  });
  if (evidence.isPending) {
    return (
      <div role="status" className="flex flex-col gap-2 p-4">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }
  if (evidence.isError) {
    return <ErrorState title={t("drawer.evidenceError")} code={evidence.error.code} />;
  }
  const wanted = new Set(insight.evidence_lift_ids);
  const rows = evidence.data.filter((row) => wanted.has(row.id));
  if (rows.length === 0) return <EmptyState title={t("drawer.evidenceEmpty")} className="py-8" />;
  const scaleMax = ciScaleMax(rows);
  return (
    <ul aria-label={t("drawer.evidence")}>
      {rows.map((row) => (
        <EvidenceRow key={row.id} row={row} scaleMax={scaleMax} />
      ))}
    </ul>
  );
}

export function InsightDrawer({
  insight,
  appNames,
  canReview,
  pending,
  onClose,
  onConfirm,
  onRetire,
}: InsightDrawerProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("components");
  const subject = insight ? insightSubject(insight) : null;

  let footer = null;
  if (insight && canReview && insight.status !== "retired") {
    footer = (
      <>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => {
            onRetire(insight);
          }}
        >
          {insight.status === "proposed" ? t("action.dismiss") : t("action.retire")}
        </Button>
        {insight.status === "proposed" ? (
          <Button
            loading={pending}
            onClick={() => {
              onConfirm(insight);
            }}
          >
            {t("action.confirm")}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <Drawer
      open={insight !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("drawer.title")}
      flush
      footer={footer}
    >
      {insight ? (
        <div className="flex flex-col">
          <div className="flex flex-col gap-2 border-b border-border p-4">
            <h3 className="text-label text-foreground-muted">{t("drawer.statement")}</h3>
            <p className="text-body">{statementText(t, insight)}</p>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-table">
              <dt className="text-foreground-muted">{t("drawer.status")}</dt>
              <dd>{t(`queue.status.${insight.status}`)}</dd>
              <dt className="text-foreground-muted">{t("drawer.scope")}</dt>
              <dd>{scopeLabel(t, tc, insight.scope, appNames).join(" · ")}</dd>
              {subject ? (
                <>
                  <dt className="text-foreground-muted">{attributeLabel(t, subject.attribute)}</dt>
                  <dd>{subject.value}</dd>
                </>
              ) : null}
              <dt className="text-foreground-muted">{t("drawer.created")}</dt>
              <dd>{formatDay(insight.created_at)}</dd>
            </dl>
            {insight.status === "retired" ? (
              <p className="text-label text-foreground-muted">{t("drawer.retiredNote")}</p>
            ) : null}
          </div>
          <h3 className="px-4 pt-3 text-label text-foreground-muted">{t("drawer.evidence")}</h3>
          <EvidenceList insight={insight} />
        </div>
      ) : null}
    </Drawer>
  );
}
