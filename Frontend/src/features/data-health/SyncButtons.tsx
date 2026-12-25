import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";

import { useRunReconcile } from "./api";

import type { SyncScope } from "./api";
import type { RateLimitWaits } from "./model";

const SCOPES: readonly SyncScope[] = ["today", "window"];
const RATE_LIMIT_NOTE_MS = 8000;

interface SyncButtonsProps {
  rateLimited: RateLimitWaits | null;
}

// Asks the worker to sync now: today only, or today and yesterday followed by the older days of the window. The pulls
// run in the background, so a button only confirms the request was queued; the list refreshes on its own schedule.
// The worker takes one request at a time, so both buttons share one mutation.
export function SyncButtons({ rateLimited }: SyncButtonsProps) {
  const { t } = useTranslation("data-health");
  const { toast } = useToast();
  const run = useRunReconcile();

  // A request cannot get past a platform's rate limit, so say which part of it will come later.
  const noteRateLimits = (): void => {
    if (rateLimited === null) return;
    toast({
      kind: "info",
      message: t("reconcile.rateLimited", { count: rateLimited.accounts, time: rateLimited.retryTime }),
      durationMs: RATE_LIMIT_NOTE_MS,
    });
  };

  const sync = (scope: SyncScope): void => {
    run.mutate(scope, {
      onSuccess: () => {
        toast({ kind: "success", message: t(`reconcile.queued.${scope}`) });
        noteRateLimits();
      },
      onError: (error) => {
        if (error.code === "RECONCILE_ALREADY_QUEUED") {
          toast({ kind: "success", message: t("reconcile.alreadyQueued") });
          noteRateLimits();
          return;
        }
        const reason = t(`reconcile.errors.${error.code}`, { defaultValue: t("errors.UNKNOWN_ERROR") });
        toast({ kind: "error", message: t("reconcile.failed", { reason }) });
      },
    });
  };

  return (
    <div className="flex flex-wrap gap-2">
      {SCOPES.map((scope) => (
        <Button
          key={scope}
          variant="secondary"
          disabled={run.isPending}
          loading={run.isPending && run.variables === scope}
          onClick={() => {
            sync(scope);
          }}
        >
          {t(`reconcile.run.${scope}`)}
        </Button>
      ))}
    </div>
  );
}
