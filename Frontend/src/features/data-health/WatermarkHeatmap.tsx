import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Panel } from "../../components/Panel";
import { Skeleton } from "../../components/Skeleton";

import { anomalyBlockingEnabled } from "./flags";
import { formatSlotDate } from "./model";

import type { Heatmap, HeatmapStatus } from "./model";

const LEGEND: readonly HeatmapStatus[] = ["ok", "pending", "gap_retrying", "anomaly_hold"];

const CELL_STYLES: Record<HeatmapStatus, string> = {
  ok: "bg-success-soft border-success/25",
  pending: "bg-neutral-badge border-border-strong",
  gap_retrying: "bg-warning border-warning",
  // The hour has its number, so it keeps the fill of an ok hour; the ring asks for a check.
  anomaly_hold: "bg-success-soft border-destructive ring-1 ring-inset ring-destructive",
};

// With blocking on, a flagged hour is not written until someone releases it.
const statusKey = (status: HeatmapStatus) =>
  status === "anomaly_hold" && anomalyBlockingEnabled()
    ? "heatmap.status.anomaly_blocked"
    : (`heatmap.status.${status}` as const);

const LABEL_WIDTH = "w-[168px]";

interface WatermarkHeatmapProps {
  heatmap: Heatmap | null;
  status: "ready" | "loading" | "error";
  onRetry: () => void;
}

function Legend() {
  const { t } = useTranslation("data-health");
  return (
    <ul aria-label={t("heatmap.legendLabel")} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {LEGEND.map((item) => (
        <li key={item} className="flex items-center gap-1.5 text-label font-normal text-foreground-muted">
          <span aria-hidden="true" className={cn("size-2.5 rounded-badge border", CELL_STYLES[item])} />
          {t(statusKey(item))}
        </li>
      ))}
    </ul>
  );
}

function HeatmapBody({ heatmap }: { heatmap: Heatmap }) {
  const { t } = useTranslation("data-health");
  const { t: tc } = useTranslation("components");
  const columns = `repeat(${String(heatmap.slots.length)}, minmax(10px, 1fr))`;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[820px] border-separate border-spacing-0">
        <caption className="sr-only">{t("heatmap.caption")}</caption>
        <thead>
          <tr>
            <th
              scope="col"
              className={cn(
                "sticky left-0 z-[1] bg-surface pr-3 text-left text-label font-normal text-foreground-muted",
                LABEL_WIDTH,
              )}
            >
              <span className="sr-only">{t("heatmap.account")}</span>
            </th>
            <th scope="col" className="pb-1.5">
              <div aria-hidden="true" className="grid gap-[2px]" style={{ gridTemplateColumns: columns }}>
                {heatmap.slots.map((slot, index) => (
                  <span
                    key={`${slot.date}-${String(slot.hour)}`}
                    className="num relative h-4 text-caption font-normal text-foreground-subtle"
                  >
                    {slot.hour % 6 === 0 ? (
                      <span className="absolute left-0 whitespace-nowrap">
                        {String(slot.hour).padStart(2, "0")}
                        {slot.hour === 0 || index === 0 ? ` · ${formatSlotDate(slot.date)}` : ""}
                      </span>
                    ) : null}
                  </span>
                ))}
              </div>
            </th>
            <th scope="col" className="w-28 pb-1.5 pl-3 text-right text-label font-normal text-foreground-muted">
              <span className="sr-only">{t("heatmap.issuesHeader")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {heatmap.rows.map((row) => (
            <tr key={row.account.id} data-testid="heatmap-row">
              <th
                scope="row"
                className={cn(
                  "sticky left-0 z-[1] bg-surface py-[3px] pr-3 text-left text-table font-normal",
                  LABEL_WIDTH,
                )}
              >
                <span className="flex items-baseline gap-1.5">
                  <span className="text-caption text-foreground-muted uppercase">{row.account.platform}</span>
                  <span className="truncate" title={row.account.name}>
                    {row.account.name}
                  </span>
                </span>
              </th>
              <td className="py-[3px]">
                <div className="grid gap-[2px]" style={{ gridTemplateColumns: columns }}>
                  {row.cells.map((cell, index) => {
                    const slot = heatmap.slots[index];
                    const text = slot
                      ? t("heatmap.cell", {
                          date: formatSlotDate(slot.date),
                          hour: slot.hour,
                          status: t(statusKey(cell)),
                        })
                      : "";
                    return (
                      <span
                        key={slot ? `${slot.date}-${String(slot.hour)}` : index}
                        data-status={cell}
                        title={text}
                        className={cn("block h-5 rounded-[2px] border", CELL_STYLES[cell])}
                      >
                        <span className="sr-only">{text}</span>
                      </span>
                    );
                  })}
                </div>
                {row.retryTime === null ? null : (
                  <p className="mt-1 mb-0.5 text-caption text-foreground-muted">
                    {t("heatmap.rateLimited", {
                      platform: tc(`filters.${row.account.platform}`, { defaultValue: row.account.platform }),
                      time: row.retryTime,
                    })}
                  </p>
                )}
              </td>
              <td className="num w-28 py-[3px] pl-3 text-right text-label font-normal whitespace-nowrap">
                {row.issues > 0 ? (
                  <span className="text-warning">{t("heatmap.issues", { count: row.issues })}</span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WatermarkHeatmap({ heatmap, status, onRetry }: WatermarkHeatmapProps) {
  const { t } = useTranslation("data-health");
  let body;
  if (status === "error") body = <ErrorState title={t("errorTitle")} onRetry={onRetry} />;
  else if (status === "loading" || heatmap === null) {
    body = (
      <div aria-busy="true" className="space-y-2">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-5 w-full" />
        ))}
      </div>
    );
  } else if (heatmap.rows.length === 0) {
    body = <EmptyState title={t("heatmap.emptyTitle")} description={t("heatmap.emptyDescription")} />;
  } else {
    const rows = heatmap.rows.filter((row) => row.issues > 0);
    body =
      rows.length === 0 ? (
        <EmptyState title={t("heatmap.clearTitle")} description={t("heatmap.clearDescription")} />
      ) : (
        <HeatmapBody heatmap={{ ...heatmap, rows }} />
      );
  }
  return (
    <Panel title={t("heatmap.title")} actions={<Legend />} bodyClassName="px-4 py-3">
      {body}
      {status === "ready" && heatmap !== null && heatmap.structureWaiting > 0 ? (
        <p className="mt-3 text-caption text-foreground-muted">
          {t("heatmap.structureWaiting", { count: heatmap.structureWaiting })}
        </p>
      ) : null}
    </Panel>
  );
}
