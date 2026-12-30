import { CircleCheck, TriangleAlert, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { ErrorState } from "../../components/ErrorState";
import { formatClock, formatInteger } from "../../components/format";
import { Skeleton } from "../../components/Skeleton";
import { Tooltip } from "../../components/Tooltip";

import { KindActionLink } from "./KindActionLink";
import { CRITICAL_KINDS, KIND_ORDER } from "./model";

import type { AlertKind } from "./model";
import type { ReactNode } from "react";

const HEADING_ID = "data-health-issues-title";

interface HealthIssuesProps {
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

interface IssueRowProps {
  kind: AlertKind;
  count: number;
  active: boolean;
  onToggle: () => void;
}

function IssueRow({ kind, count, active, onToggle }: IssueRowProps) {
  const { t } = useTranslation("data-health");
  const critical = CRITICAL_KINDS.has(kind);
  // Enrichment is a service that is up or down, so a count of its alerts would say nothing.
  const isEnrichment = kind === "enrichment_down";
  const value = isEnrichment ? t("strip.enrichmentDown") : formatInteger(count);
  const label = t(`kind.${kind}`);
  return (
    <li
      data-testid={`health-${kind}`}
      className={cn(
        "col-span-full grid grid-cols-subgrid items-center gap-x-4 gap-y-3 px-4 py-3.5",
        "border-t border-border first:border-t-0",
        active && "bg-primary-soft",
      )}
    >
      <span
        className={cn(
          "flex min-w-13 flex-col items-start justify-center text-foreground",
          isEnrichment ? "gap-0.5 text-label font-semibold" : "text-kpi tabular-nums",
        )}
      >
        {isEnrichment ? <Unplug aria-hidden="true" className="size-4" /> : null}
        <span>{value}</span>
      </span>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-body font-semibold">
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", critical ? "bg-destructive" : "bg-warning")}
          />
          {label}
        </h3>
        <p className="mt-0.5 text-table text-foreground-nav">{t(`strip.tip.${kind}`)}</p>
      </div>
      <div
        className={cn(
          "col-span-2 flex flex-wrap items-center gap-2 max-md:-ml-3",
          // One column per action, so each lines up down the list, also in a row that has no link.
          "md:grid md:grid-cols-subgrid",
        )}
      >
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={active}
          aria-label={t("strip.filter", { kind: label, value })}
          className={cn(active && "bg-surface")}
          onClick={onToggle}
        >
          {t("strip.show")}
        </Button>
        <KindActionLink kind={kind} />
      </div>
    </li>
  );
}

function IssuesSkeleton() {
  const { t: tc } = useTranslation("common");
  return (
    <div role="status" className="flex flex-col gap-2.5">
      <span className="sr-only">{tc("state.loading")}</span>
      {[0, 1, 2].map((index) => (
        <Skeleton key={index} className="h-20 w-full rounded-panel" />
      ))}
    </div>
  );
}

// What the page knows for sure: signals without an open alert.
function OkLine({ kinds }: { kinds: readonly AlertKind[] }) {
  const { t } = useTranslation("data-health");
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-table">
      <h3 id="data-health-ok-title" className="font-semibold">
        {t("strip.okTitle")}
      </h3>
      <ul aria-labelledby="data-health-ok-title" className="contents">
        {kinds.map((kind) => (
          <li key={kind} data-testid={`health-${kind}`} className="inline-flex items-center gap-1.5">
            <CircleCheck aria-hidden="true" className="size-4 text-success" />
            {t(`kind.${kind}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReconcileLine({ reconciliation }: { reconciliation: ReconciliationStatus | undefined }) {
  const { t } = useTranslation("data-health");
  const failedAt = failedSinceLastRun(reconciliation);
  let lastRun = "—";
  if (reconciliation !== undefined) {
    const clock = reconciliation.lastRunAt === null ? null : formatClock(reconciliation.lastRunAt);
    lastRun = clock ?? t("strip.neverRun");
  }
  return (
    <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-2 text-table">
      <Fact testId="health-suspect" label={t("strip.suspectHours")}>
        {reconciliation === undefined ? "—" : formatInteger(reconciliation.suspectHours)}
      </Fact>
      <Fact
        testId="health-reconcile"
        label={t("strip.lastReconcile")}
        note={
          failedAt === null ? null : (
            <FailedRunLine label={t("strip.reconcileFailed", { time: failedAt })} error={reconciliation?.lastError} />
          )
        }
      >
        {lastRun}
      </Fact>
    </dl>
  );
}

interface FactProps {
  testId: string;
  label: string;
  children: ReactNode;
  note?: ReactNode;
}

function Fact({ testId, label, children, note }: FactProps) {
  return (
    <div data-testid={testId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <dt className="text-foreground-muted">{label}</dt>
      <dd className="font-semibold tabular-nums">{children}</dd>
      {note ? <dd>{note}</dd> : null}
    </div>
  );
}

function FailedRunLine({ label, error }: { label: string; error: string | null | undefined }) {
  const line = (
    <span {...(error ? { tabIndex: 0 } : {})} className="inline-flex items-center gap-1 text-warning">
      <TriangleAlert aria-hidden="true" className="size-3.5" />
      <span>{label}</span>
    </span>
  );
  return error ? <Tooltip content={error}>{line}</Tooltip> : line;
}

export function HealthIssues({
  counts,
  loading,
  failed,
  errorCode,
  onRetry,
  activeKind,
  onSelectKind,
  reconciliation,
}: HealthIssuesProps) {
  const { t } = useTranslation("data-health");
  const open = counts === null ? [] : KIND_ORDER.filter((kind) => counts[kind] > 0);
  const fine = counts === null ? [] : KIND_ORDER.filter((kind) => counts[kind] === 0);
  const total = counts === null ? 0 : open.reduce((sum, kind) => sum + counts[kind], 0);

  let body;
  if (failed) body = <ErrorState title={t("errorTitle")} code={errorCode} onRetry={onRetry} className="py-6" />;
  else if (loading || counts === null) body = <IssuesSkeleton />;
  else if (open.length === 0) {
    body = (
      <p className="flex items-center gap-2.5 rounded-panel border border-border bg-surface px-4 py-3.5 text-body font-semibold">
        <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" />
        {t("strip.clear")}
      </p>
    );
  } else {
    body = (
      <ul
        aria-labelledby={HEADING_ID}
        className={cn(
          "grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 overflow-hidden rounded-panel border border-border bg-surface",
          "md:grid-cols-[auto_minmax(0,1fr)_auto_auto]",
        )}
      >
        {open.map((kind) => (
          <IssueRow
            key={kind}
            kind={kind}
            count={counts[kind]}
            active={activeKind === kind}
            onToggle={() => {
              onSelectKind(activeKind === kind ? null : kind);
            }}
          />
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby={HEADING_ID} aria-busy={loading || undefined} className="min-w-0">
      <header className="mb-3 flex min-h-control flex-wrap items-center gap-x-2.5 gap-y-2">
        <h2 id={HEADING_ID} className="text-section">
          {t("strip.attention")}
        </h2>
        {open.length === 0 ? null : (
          <span className="inline-flex h-[22px] items-center rounded-badge bg-neutral-badge px-2 text-label text-neutral-badge-fg">
            {t("strip.total", { value: formatInteger(total) })}
          </span>
        )}
      </header>
      {body}
      <div className="mt-4 flex flex-col gap-2.5">
        {fine.length === 0 ? null : <OkLine kinds={fine} />}
        <ReconcileLine reconciliation={reconciliation} />
      </div>
    </section>
  );
}
