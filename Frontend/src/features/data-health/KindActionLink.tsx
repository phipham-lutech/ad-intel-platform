import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { KIND_ACTIONS } from "./model";

import type { AlertKind } from "./model";

// Looks like the small secondary Button; it goes to another page, so it stays a link.
const LINK_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-control border border-border-strong bg-surface px-3 text-table " +
  "font-semibold whitespace-nowrap text-foreground hover:border-border-hover";

export function KindActionLink({ kind }: { kind: AlertKind }) {
  const { t } = useTranslation("data-health");
  const action = KIND_ACTIONS[kind];
  if (action === "openConnections") {
    return (
      <Link to="/settings/connections" className={LINK_CLASS}>
        {t("action.openConnections")}
      </Link>
    );
  }
  if (action !== "resolve") return null;
  return (
    <Link to="/settings" className={LINK_CLASS}>
      {t("action.resolve")}
    </Link>
  );
}
