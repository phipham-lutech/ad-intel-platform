import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";

import { useSyncHours } from "./api";
import { hourSyncItems } from "./hour-selection";

import type { HourSelection } from "./hour-selection";
import type { RateLimitWaits } from "./model";

const RATE_LIMIT_NOTE_MS = 8000;

interface HourSyncBarProps {
  selection: HourSelection;
  waitsOf: (accountIds: ReadonlySet<string>) => RateLimitWaits | null;
}

// Sends the hours picked on the heatmap. It stays in view while the heatmap scrolls, and is there before anything is
// picked, so the cells are known to be clickable and picking the first one moves nothing.
export function HourSyncBar({ selection, waitsOf }: HourSyncBarProps) {
  const { t } = useTranslation("data-health");
  const { toast } = useToast();
  const run = useSyncHours();
  const { picked, pickable, sent } = selection;
  const count = picked.size;

  const send = (): void => {
    const hours = [...picked].flatMap((key) => pickable.get(key) ?? []);
    run.mutate(hourSyncItems(hours), {
      onSuccess: () => {
        selection.markSent(picked);
        toast({ kind: "success", message: t("hourSync.queued", { count }) });
        const waits = waitsOf(new Set(hours.map((hour) => hour.accountId)));
        if (waits === null) return;
        toast({
          kind: "info",
          message: t("reconcile.rateLimited", { count: waits.accounts, time: waits.retryTime }),
          durationMs: RATE_LIMIT_NOTE_MS,
        });
      },
      onError: (error) => {
        const reason = t(`reconcile.errors.${error.code}`, { defaultValue: t("errors.UNKNOWN_ERROR") });
        toast({ kind: "error", message: t("reconcile.failed", { reason }) });
      },
    });
  };

  let status = t("hourSync.hint");
  if (sent.size > 0) status = t("hourSync.waiting", { count: sent.size });
  if (count > 0) status = t("hourSync.picked", { count });

  return (
    <div className="sticky bottom-0 z-[2] -mx-4 mt-3 -mb-3 flex flex-wrap items-center gap-2 rounded-b-panel border-t border-border bg-surface px-4 py-2">
      <p role="status" className="mr-auto text-table text-foreground-muted">
        {status}
      </p>
      {count > 0 ? (
        <Button variant="ghost" disabled={run.isPending} onClick={selection.clear}>
          {t("hourSync.clear")}
        </Button>
      ) : null}
      <Button disabled={count === 0} loading={run.isPending} onClick={send}>
        {count === 0 ? t("hourSync.run") : t("hourSync.runCount", { count })}
      </Button>
    </div>
  );
}
