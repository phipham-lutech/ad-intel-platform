import { useTranslation } from "react-i18next";

import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";

import { STREAM_COLORS, STREAMS, streamAmounts, usd } from "./figures";
import { sharesOf } from "./shares";

import type { DailyFigures, RevenueSplit } from "../api";

function MixRow({ period, split }: { period: string; split: RevenueSplit }) {
  const { t } = useTranslation("campaigns");
  const amounts = streamAmounts(split);
  const shares = amounts === null ? null : sharesOf(amounts);
  const shareText = (index: number): string => `${(shares?.[index] ?? 0).toFixed(1)}%`;
  const summary = STREAMS.map(
    (stream, index) => `${t(`drawer.kpi.${stream}`)} ${usd(amounts?.[index] ?? 0)} (${shareText(index)})`,
  ).join(", ");

  return (
    <div className="flex flex-col gap-2" data-testid={`mix-${period}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-label">{t(`drawer.mix.${period}`)}</span>
        <span className="num text-table">
          {split.counted.pending || split.counted.value === null ? (
            <PendingValue value={null} reason={t("drawer.kpi.pendingRevenue")} />
          ) : (
            usd(split.counted.value)
          )}
        </span>
      </div>
      {shares === null ? (
        <p className="rounded-control bg-surface-muted px-3 py-2 text-caption text-foreground-muted">
          {amounts === null ? t("drawer.kpi.pendingRevenue") : t("drawer.mix.empty")}
        </p>
      ) : (
        <>
          <div
            role="img"
            aria-label={t("drawer.mix.aria", { period: t(`drawer.mix.${period}`), parts: summary })}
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

export function RevenueMix({ figures }: { figures: DailyFigures }) {
  const { t } = useTranslation("campaigns");
  return (
    <Panel title={t("drawer.mix.title")} headingLevel={3} bodyClassName="flex flex-col gap-5">
      <MixRow period="d0" split={figures.revenue_d0} />
      <MixRow period="dn" split={figures.revenue_dn} />
    </Panel>
  );
}
