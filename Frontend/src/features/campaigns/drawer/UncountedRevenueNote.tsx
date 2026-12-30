import { Link } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../../app/api";
import { useAccess } from "../../../app/permissions";

// Without a Monetization the API counts ad revenue only, so IAP and Sub read as $0 whatever Adjust reports.
export function UncountedRevenueNote({ appId }: { appId: string | null | undefined }) {
  const { t } = useTranslation("campaigns");
  const apps = useApps();
  const { holds } = useAccess();
  const app = apps.data?.find((candidate) => candidate.id === appId);
  if (app?.monetization !== null) return null;
  return (
    <p
      role="note"
      className="flex items-start gap-2.5 rounded-control bg-warning-soft px-3.5 py-3 text-table text-foreground"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <span>
        {t("drawer.uncounted.text", { app: app.name })}{" "}
        {holds("connections.view") ? (
          <Link to="/settings/apps" className="font-semibold text-primary hover:underline">
            {t("drawer.uncounted.link")}
          </Link>
        ) : (
          t("drawer.uncounted.ask")
        )}
      </span>
    </p>
  );
}
