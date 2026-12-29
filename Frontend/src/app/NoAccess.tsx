import { Link } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { toAppPath } from "./nav";

import type { NavDefinition } from "./nav";

export function NoAccess({ fallback }: { fallback: NavDefinition | undefined }) {
  const { t } = useTranslation("common");
  return (
    <section
      aria-labelledby="no-access-title"
      className="flex flex-col items-center gap-2 rounded-panel border border-border bg-surface px-4 py-12 text-center"
    >
      <Lock aria-hidden="true" className="size-6 text-foreground-subtle" />
      <h1 id="no-access-title" className="text-body font-semibold text-foreground">
        {t("noAccess.title")}
      </h1>
      <p className="text-table text-foreground-muted">{t("noAccess.description")}</p>
      {fallback === undefined ? null : (
        <Link to={toAppPath(fallback.to)} className="mt-2 text-table font-medium text-primary hover:underline">
          {t("noAccess.goTo", { page: t(fallback.labelKey) })}
        </Link>
      )}
    </section>
  );
}
