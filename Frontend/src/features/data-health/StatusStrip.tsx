import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { ErrorState } from "../../components/ErrorState";
import { formatClock, formatInteger } from "../../components/format";
import { Skeleton } from "../../components/Skeleton";
import { Tooltip } from "../../components/Tooltip";

import { STRIP_KINDS } from "./model";

import type { AlertKind } from "./model";

interface StatusStripProps {
  counts: Record<AlertKind, number> | null;
  loading: boolean;
  errorCode?: string | undefined;
  failed: boolean;
  onRetry: () => void;
  activeKind: AlertKind | null;
  onSelectKind: (kind: AlertKind | null) => void;
  reconciliation?: ReconciliationStatus | undefined;
}

export interface ReconciliationStatus {
  lastRunAt: string | null;
  lastFailedAt: string | null;
  lastError: string | null;
  suspectHours: number;
}

// The time of the newest failed run when no clean run came after it, else null.
function failedSinceLastRun(reconciliation: ReconciliationStatus | undefined): string | null {
  const failedAt = reconciliation?.lastFailedAt;
  if (failedAt == null) return null;
  const lastRunAt = reconciliation?.lastRunAt;
  if (lastRunAt != null && Date.parse(failedAt) <= Date.parse(lastRunAt)) return null;
  return formatClock(failedAt);
}

export function StatusStrip({
  counts,
  loading,
  failed,
  errorCode,
  onRetry,
  activeKind,
  onSelectKind,
  reconciliation,
}: StatusStripProps) {
  const { t } = useTranslation("data-health");
  const failedAt = failedSinceLastRun(reconciliation);
  if (failed) {
    return (
      <div className="rounded-panel border border-border bg-surface">
        <ErrorState title={t("errorTitle")} code={errorCode} onRetry={onRetry} className="py-6" />
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label={t("strip.label")}
      aria-busy={loading || undefined}
      className="overflow-hidden rounded-panel border border-border bg-surface"
    >
      <ul className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {STRIP_KINDS.map((kind) => {
          const count = counts?.[kind] ?? 0;
          const attention = count > 0;
          const pressed = activeKind === kind;
          const isEnrichment = kind === "enrichment_down";
          const value = isEnrichment
            ? t(attention ? "strip.enrichmentDown" : "strip.enrichmentOk")
            : formatInteger(count);
          const label = t(`kind.${kind}`);
          return (
            <li
              key={kind}
              data-testid={`health-${kind}`}
              className="min-w-0 shadow-[1px_0_0_0_var(--border),0_1px_0_0_var(--border)]"
            >
              <div className="flex items-center gap-1 px-4 pt-3.5 text-label text-foreground-muted">
                {label}
                <Tooltip content={t(`strip.tip.${kind}`)}>
                  <span tabIndex={0} role="img" aria-label={t(`strip.tip.${kind}`)} className="text-foreground-subtle">
                    <Info aria-hidden="true" className="size-3" />
                  </span>
                </Tooltip>
              </div>
              <button
                type="button"
                aria-pressed={pressed}
                aria-label={t("strip.filter", { kind: label, value })}
                onClick={() => {
                  onSelectKind(pressed ? null : kind);
                }}
                className={cn(
                  "block w-full cursor-pointer px-4 pt-1 pb-3.5 text-left hover:bg-background",
                  pressed && "bg-primary-soft hover:bg-primary-soft",
                )}
              >
                {loading ? (
                  <>
                    <Skeleton className="mt-1 h-6 w-16" />
                    <Skeleton className="mt-2 h-3 w-14" />
                  </>
                ) : (
                  <>
                    <span className="num block text-left text-kpi">{value}</span>
                    <span
                      className={cn(
                        "mt-0.5 flex items-center gap-1.5 text-caption font-normal",
                        attention ? "text-warning" : "text-success",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn("size-1.5 rounded-full", attention ? "bg-warning" : "bg-success")}
                      />
                      {t(attention ? "strip.attention" : "strip.ok")}
                    </span>
                  </>
                )}
              </button>
            </li>
          );
        })}
        <li data-testid="health-suspect" className="block px-4 pt-1 pb-3.5">
          <span className="num block text-left text-kpi">
            {reconciliation === undefined ? "—" : String(reconciliation.suspectHours)}
          </span>
          <span className="mt-0.5 block text-caption font-normal text-foreground-muted">{t("strip.suspectHours")}</span>
        </li>
        <li data-testid="health-reconcile" className="block px-4 pt-1 pb-3.5">
          <span className="num block text-left text-kpi">
            {reconciliation?.lastRunAt == null
              ? t("strip.neverRun")
              : (formatClock(reconciliation.lastRunAt) ?? t("strip.neverRun"))}
          </span>
          <span className="mt-0.5 block text-caption font-normal text-foreground-muted">
            {t("strip.lastReconcile")}
          </span>
          {failedAt === null ? null : (
            <FailedRunLine label={t("strip.reconcileFailed", { time: failedAt })} error={reconciliation?.lastError} />
          )}
        </li>
      </ul>
    </div>
  );
}

function FailedRunLine({ label, error }: { label: string; error: string | null | undefined }) {
  const line = (
    <span {...(error ? { tabIndex: 0 } : {})} className="mt-0.5 block text-caption font-normal text-warning">
      <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-warning align-middle" />
      {label}
    </span>
  );
  return error ? <Tooltip content={error}>{line}</Tooltip> : line;
}
