import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";

import { useRunReconcile } from "./api";

// Asks the worker to sync now: today first, then the last 7 days. The pulls run in the background, so the button only
// confirms the request was queued; the list refreshes on its own schedule.
export function RunReconcileButton() {
  const { t } = useTranslation("data-health");
  const { toast } = useToast();
  const run = useRunReconcile();
  return (
    <Button
      variant="secondary"
      loading={run.isPending}
      onClick={() => {
        run.mutate(undefined, {
          onSuccess: () => {
            toast({ kind: "success", message: t("reconcile.queued") });
          },
          onError: (error) => {
            if (error.code === "RECONCILE_ALREADY_QUEUED") {
              toast({ kind: "success", message: t("reconcile.alreadyQueued") });
              return;
            }
            const reason = t(`reconcile.errors.${error.code}`, { defaultValue: t("errors.UNKNOWN_ERROR") });
            toast({ kind: "error", message: t("reconcile.failed", { reason }) });
          },
        });
      }}
    >
      {t("reconcile.run")}
    </Button>
  );
}
