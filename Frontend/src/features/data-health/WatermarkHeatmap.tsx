import { useTranslation } from "react-i18next";

import { AccordionPanel } from "../../components/AccordionPanel";
import { cn } from "../../components/cn";
import { CountBadge } from "../../components/CountBadge";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";

import { anomalyBlockingEnabled } from "./flags";
import { hourKey, useHourSelection } from "./hour-selection";
import { HourSyncBar } from "./HourSyncBar";
import { formatSlotDate } from "./model";

import type { AccordionState } from "../../components/AccordionPanel";
import type { HourSelection } from "./hour-selection";
import type { Heatmap, HeatmapRow, HeatmapSlot, HeatmapStatus, RateLimitWaits } from "./model";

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

interface WatermarkHeatmapProps extends AccordionState {
  heatmap: Heatmap | null;
  status: "ready" | "loading" | "error";
  onRetry: () => void;
  // The rate limits that hold back the pulls of these Ad Accounts.
  waitsOf: (accountIds: ReadonlySet<string>) => RateLimitWaits | null;
}

function Legend() {
  const { t } = useTranslation("data-health");
  return (
    <ul aria-label={t("heatmap.legendLabel")} className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {LEGEND.map((item) => (
        <li key={item} className="flex items-center gap-1.5 text-label font-normal text-foreground-muted">
          <span aria-hidden="true" className={cn("size-3.5 rounded-block border", CELL_STYLES[item])} />
          {t(statusKey(item))}
        </li>
      ))}
    </ul>
  );
}

// Why the row has missing hours, when the page knows it.
function RowNote({ row }: { row: HeatmapRow }) {
  const { t } = useTranslation("data-health");
  const { t: tc } = useTranslation("components");
  const platform = tc(`filters.${row.account.platform}`, { defaultValue: row.account.platform });
  if (row.blockedBy !== null) {
    return (
      <p
        className={cn(
          "mt-1 mb-0.5 text-caption",
          row.blockedBy === "inactive" ? "text-foreground-muted" : "text-destructive",
        )}
      >
        {t(`heatmap.blocked.${row.blockedBy}`, { platform })}
      </p>
    );
  }
  if (row.retryTime === null) return null;
  return (
    <p className="mt-1 mb-0.5 text-caption text-foreground-muted">
      {t("heatmap.rateLimited", { platform, time: row.retryTime })}
    </p>
  );
}

interface HeatmapCellProps {
  slot: HeatmapSlot;
  status: HeatmapStatus;
  account: HeatmapRow["account"];
  selection: HourSelection;
}

// An hour that can be synced again is a toggle; an ok hour, or one of an Ad Account that is not pulled, is only a
// colour.
function HeatmapCell({ slot, status, account, selection }: HeatmapCellProps) {
  const { t } = useTranslation("data-health");
  const key = hourKey(account.id, slot.date, slot.hour);
  const text = t("heatmap.cell", { date: formatSlotDate(slot.date), hour: slot.hour, status: t(statusKey(status)) });
  const style = cn("block h-6.5 w-full rounded-block border", CELL_STYLES[status]);
  if (selection.sent.has(key)) {
    const sentText = t("hourSync.sentCell", { cell: text });
    return (
      <span data-status={status} data-sent="" title={sentText} className={cn(style, "motion-safe:animate-pulse")}>
        <span className="sr-only">{sentText}</span>
      </span>
    );
  }
  if (!selection.pickable.has(key)) {
    return (
      <span data-status={status} title={text} className={style}>
        <span className="sr-only">{text}</span>
      </span>
    );
  }
  const picked = selection.picked.has(key);
  return (
    <button
      type="button"
      data-status={status}
      aria-pressed={picked}
      title={text}
      className={cn(
        style,
        "cursor-pointer hover:border-foreground",
        picked && "border-primary bg-primary ring-primary hover:border-primary",
      )}
      onClick={() => {
        selection.toggle(key);
      }}
    >
      <span className="sr-only">
        {account.name} {text}
      </span>
    </button>
  );
}

// The number of hours that need attention, which also picks all of them.
function RowIssues({ row, selection }: { row: HeatmapRow; selection: HourSelection }) {
  const { t } = useTranslation("data-health");
  if (row.issues === 0) return null;
  const text = t("heatmap.issues", { count: row.issues });
  const open = [...selection.pickable].filter(
    ([key, hour]) => hour.accountId === row.account.id && !selection.sent.has(key),
  );
  if (open.length === 0) return <span className="text-warning">{text}</span>;
  return (
    <button
      type="button"
      aria-pressed={open.every(([key]) => selection.picked.has(key))}
      title={t("hourSync.pickRow", { account: row.account.name })}
      className="cursor-pointer rounded-badge text-warning underline decoration-dotted underline-offset-2 hover:decoration-solid"
      onClick={() => {
        selection.toggleRow(row);
      }}
    >
      {text}
      <span className="sr-only"> · {t("hourSync.pickRow", { account: row.account.name })}</span>
    </button>
  );
}

function HeatmapBody({ heatmap, selection }: { heatmap: Heatmap; selection: HourSelection }) {
  const { t } = useTranslation("data-health");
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
              <div aria-hidden="true" className="grid gap-[3px]" style={{ gridTemplateColumns: columns }}>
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
                <div className="grid gap-[3px]" style={{ gridTemplateColumns: columns }}>
                  {heatmap.slots.map((slot, index) => (
                    <HeatmapCell
                      key={`${slot.date}-${String(slot.hour)}`}
                      slot={slot}
                      status={row.cells[index] ?? "ok"}
                      account={row.account}
                      selection={selection}
                    />
                  ))}
                </div>
                <RowNote row={row} />
              </td>
              <td className="num w-28 py-[3px] pl-3 text-right text-label font-normal whitespace-nowrap">
                <RowIssues row={row} selection={selection} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WatermarkHeatmap({ heatmap, status, onRetry, waitsOf, open, onOpenChange }: WatermarkHeatmapProps) {
  const { t } = useTranslation("data-health");
  const selection = useHourSelection(heatmap);
  const withIssues = heatmap?.rows.filter((row) => row.issues > 0) ?? [];
  let body;
  if (status === "error") body = <ErrorState title={t("errorTitle")} onRetry={onRetry} />;
  else if (status === "loading" || heatmap === null) {
    body = (
      <div aria-busy="true" className="space-y-2">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-6.5 w-full" />
        ))}
      </div>
    );
  } else if (heatmap.rows.length === 0) {
    body = <EmptyState title={t("heatmap.emptyTitle")} description={t("heatmap.emptyDescription")} />;
  } else {
    body =
      withIssues.length === 0 ? (
        <EmptyState title={t("heatmap.clearTitle")} description={t("heatmap.clearDescription")} />
      ) : (
        <HeatmapBody heatmap={{ ...heatmap, rows: withIssues }} selection={selection} />
      );
  }
  return (
    <AccordionPanel
      title={t("heatmap.title")}
      badge={
        status === "ready" && withIssues.length > 0 ? (
          <CountBadge tone="warning">{t("section.accounts", { count: withIssues.length })}</CountBadge>
        ) : null
      }
      open={open}
      onOpenChange={onOpenChange}
      bodyClassName="space-y-3"
    >
      <Legend />
      {body}
      {status === "ready" && heatmap !== null && heatmap.inactiveWithOlderGaps > 0 ? (
        <p className="mt-3 text-caption text-foreground-muted">
          {t("heatmap.inactiveHidden", { count: heatmap.inactiveWithOlderGaps })}
        </p>
      ) : null}
      {status === "ready" && heatmap !== null && heatmap.structureWaiting > 0 ? (
        <p className="mt-3 text-caption text-foreground-muted">
          {t("heatmap.structureWaiting", { count: heatmap.structureWaiting })}
        </p>
      ) : null}
      {status === "ready" && selection.pickable.size > 0 ? (
        <HourSyncBar selection={selection} waitsOf={waitsOf} />
      ) : null}
    </AccordionPanel>
  );
}
