import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps, useMe } from "../../app/api";
import { ConfirmDialog } from "../../components/Dialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Panel } from "../../components/Panel";
import { Skeleton } from "../../components/Skeleton";
import { TabPanel, Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";

import { useInsights, useInsightsEvidence, useReviewInsight } from "./api";
import { InsightDrawer } from "./InsightDrawer";
import { InsightRow } from "./InsightRow";
import { byStatus, ciScaleMax, countByStatus, INSIGHT_STATUSES, matchesFilters } from "./model";

import type { FilterState } from "../../components/filters";
import type { TabItem } from "../../components/Tabs";
import type { Insight, InsightStatus } from "./model";

const REVIEW_PERMISSION = "insights.review";

const toStatus = (value: string): InsightStatus => INSIGHT_STATUSES.find((status) => status === value) ?? "proposed";

function QueueSkeleton() {
  const { t: tc } = useTranslation("common");
  return (
    <div role="status" className="divide-y divide-border">
      <span className="sr-only">{tc("state.loading")}</span>
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex flex-col gap-2.5 px-3 py-5">
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}

export function InsightQueue({ filters }: { filters: FilterState }) {
  const { t } = useTranslation("insights");
  const { toast } = useToast();
  const [status, setStatus] = useState<InsightStatus>("proposed");
  const [openId, setOpenId] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<Insight | null>(null);

  const insights = useInsights(filters);
  const me = useMe();
  const apps = useApps();
  const review = useReviewInsight();
  const canReview = me.data?.permissions.includes(REVIEW_PERMISSION) ?? false;
  const appNames = useMemo(() => new Map((apps.data ?? []).map((app) => [app.id, app.name])), [apps.data]);

  const scoped = useMemo(
    () => (insights.data ?? []).filter((insight) => matchesFilters(insight, filters)),
    [insights.data, filters],
  );
  const counts = countByStatus(scoped);
  const visible = byStatus(scoped, status);
  const evidence = useInsightsEvidence(visible);
  const scaleMax = ciScaleMax([...evidence.rows.values()]);
  const opened = scoped.find((insight) => insight.id === openId) ?? null;

  const tabs: TabItem[] = INSIGHT_STATUSES.map((value) => ({
    value,
    label: t(`queue.status.${value}`),
    ...(insights.isSuccess ? { count: counts[value] } : {}),
  }));

  const apply = (insight: Insight, next: "confirmed" | "retired"): void => {
    review.mutate(
      { id: insight.id, status: next },
      {
        onSuccess: () => {
          toast({
            message: t(next === "confirmed" ? "action.confirmedToast" : "action.retiredToast"),
            kind: "success",
          });
        },
        onError: () => {
          toast({ message: t("action.failedToast"), kind: "error" });
        },
        onSettled: () => {
          setRetiring(null);
        },
      },
    );
  };

  const pendingId = review.isPending ? review.variables.id : null;

  let body;
  if (insights.isPending) {
    body = <QueueSkeleton />;
  } else if (insights.isError) {
    body = <ErrorState title={t("queue.error")} code={insights.error.code} onRetry={() => void insights.refetch()} />;
  } else if (visible.length === 0) {
    body = <EmptyState title={t(`queue.empty.${status}`)} description={t("queue.empty.hint")} />;
  } else {
    body = (
      <ul aria-label={t("queue.listLabel", { status: t(`queue.status.${status}`) })} className="divide-y divide-border">
        {visible.map((insight) => (
          <InsightRow
            key={insight.id}
            insight={insight}
            evidence={evidence.rows.get(insight.id) ?? null}
            evidenceLoading={evidence.isPending}
            scaleMax={scaleMax}
            appNames={appNames}
            canReview={canReview}
            pending={pendingId === insight.id}
            onOpen={(target) => {
              setOpenId(target.id);
            }}
            onConfirm={(target) => {
              apply(target, "confirmed");
            }}
            onRetire={setRetiring}
          />
        ))}
      </ul>
    );
  }

  return (
    <Panel id="insight-queue" title={t("queue.title")}>
      <p className="mb-3 text-label font-normal text-foreground-muted">{t("queue.description")}</p>
      <Tabs
        items={tabs}
        value={status}
        onValueChange={(value) => {
          setStatus(toStatus(value));
        }}
        ariaLabel={t("queue.tabsLabel")}
      >
        <TabPanel value={status}>{body}</TabPanel>
      </Tabs>
      <InsightDrawer
        insight={opened}
        appNames={appNames}
        canReview={canReview}
        pending={pendingId !== null && pendingId === opened?.id}
        onClose={() => {
          setOpenId(null);
        }}
        onConfirm={(target) => {
          apply(target, "confirmed");
        }}
        onRetire={setRetiring}
      />
      <ConfirmDialog
        open={retiring !== null}
        onOpenChange={(open) => {
          if (!open) setRetiring(null);
        }}
        title={t("action.retireTitle")}
        description={t("action.retireDescription")}
        confirmLabel={t("action.retireConfirm")}
        destructive
        loading={review.isPending}
        onConfirm={() => {
          if (retiring) apply(retiring, "retired");
        }}
      />
    </Panel>
  );
}
