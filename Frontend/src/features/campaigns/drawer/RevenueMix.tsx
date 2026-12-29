import { useTranslation } from "react-i18next";

import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";

import { dnAgeSpan } from "./cohortAges";
import { numberOf, STREAM_COLORS, STREAMS, streamAmounts, usd } from "./figures";
import { sharesOf } from "./shares";

import type { DailyReport, RevenueSplit } from "../api";

interface MixRowProps {
  period: string;
  label: string;
  note?: string | undefined;
  split: RevenueSplit | null;
  pendingReason?: string | undefined;
}

function MixRow({ period, label, note, split, pendingReason }: MixRowProps) {
  const { t } = useTranslation("campaigns");
  const reason = pendingReason ?? t("drawer.kpi.pendingRevenue");
  const counted = split === null ? null : numberOf(split.counted);
  const amounts = split === null ? null : streamAmounts(split);
  const shares = amounts === null ? null : sharesOf(amounts);
  const shareText = (index: number): string => `${(shares?.[index] ?? 0).toFixed(1)}%`;
  const summary = STREAMS.map(
    (stream, index) => `${t(`drawer.kpi.${stream}`)} ${usd(amounts?.[index] ?? 0)} (${shareText(index)})`,
  ).join(", ");

  return (
    <div className="flex flex-col gap-2" data-testid={`mix-${period}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 text-label">
          {label}
          {note ? <span className="ml-1.5 text-caption font-normal text-foreground-muted">{note}</span> : null}
        </span>
        <span className="num text-table">
          {counted === null ? <PendingValue value={null} reason={reason} /> : usd(counted)}
        </span>
      </div>
      {shares === null ? (
        <p className="rounded-control bg-surface-muted px-3 py-2 text-caption text-foreground-muted">
          {amounts === null ? reason : t("drawer.mix.empty")}
        </p>
      ) : (
        <>
          <div
            role="img"
            aria-label={t("drawer.mix.aria", { period: label, parts: summary })}
            className="flex h-3 gap-px overflow-hidden rounded-badge bg-surface-muted"
          >
            {STREAMS.map((stream, index) =>
              (shares[index] ?? 0) > 0 ? (
                <span key={stream} style={{ width: `${String(shares[index])}%`, background: STREAM_COLORS[stream] }} />
              ) : null,
            )}
          </div>
          <ul className="grid grid-cols-3 gap-2">
            {STREAMS.map((stream, index) => (
              <li key={stream} className="min-w-0">
                <span className="flex items-center gap-1.5 text-caption text-foreground-muted">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-[2px]"
                    style={{ background: STREAM_COLORS[stream] }}
                  />
                  {t(`drawer.kpi.${stream}`)}
                </span>
                <span className="num block !text-left text-table">{usd(amounts?.[index] ?? 0)}</span>
                <span className="num block !text-left text-caption font-normal text-foreground-muted">
                  {shareText(index)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function RevenueMix({ report }: { report: DailyReport }) {
  const { t } = useTranslation("campaigns");
  const age = dnAgeSpan(report.days);
  const dnLabel = age === null ? t("drawer.mix.dn") : t("drawer.mix.dnAge", { age });
  const d3 = report.cohort_ages.find((found) => found.age === "d3");
  return (
    <Panel title={t("drawer.mix.title")} headingLevel={3} bodyClassName="flex flex-col gap-5">
      <MixRow period="d0" label={t("drawer.mix.d0")} split={report.totals.revenue_d0} />
      <MixRow
        period="d3"
        label={t("drawer.mix.d3")}
        note={d3 && t("drawer.mix.installDays", { count: d3.install_days })}
        split={d3?.revenue ?? null}
        pendingReason={t("drawer.mix.d3Pending")}
      />
      <MixRow period="dn" label={dnLabel} split={report.totals.revenue_dn} />
    </Panel>
  );
}
