import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";

import { useRunReconcile } from "./api";

// Asks the worker for one reconciliation pass now. The pass runs in the background, so the button only confirms
// the request was queued; the list refreshes on its own schedule.
export function RunReconcileButton() {
  const { t } = useTranslation("data-health");
  const { toast } = useToast();
  const run = useRunReconcile();
  return (
    <Button
      variant="secondary"
      disabled={run.isPending}
      onClick={() => {
        run.mutate(undefined, {
          onSuccess: () => {
            toast({ kind: "success", message: t("reconcile.queued") });
          },
          onError: (error) => {
            toast({ kind: "error", message: t("reconcile.failed", { reason: error.message }) });
          },
        });
      }}
    >
      {t("reconcile.run")}
    </Button>
  );
}
