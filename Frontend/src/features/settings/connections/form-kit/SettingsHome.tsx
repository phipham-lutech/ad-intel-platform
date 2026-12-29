import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../../app/permissions";
import { PageHeader } from "../../../../components/PageHeader";

import { SETTINGS_SECTIONS } from "./sections";

export function SettingsHome() {
  const { t } = useTranslation("settingsCommon");
  const access = useAccess();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title={t("title")} />
      <ul className="divide-y divide-border rounded-panel border border-border bg-surface">
        {SETTINGS_SECTIONS.filter((section) => access.holds(section.permission)).map((section) => (
          <li key={section.key}>
            <Link to={section.to} className="flex flex-col gap-0.5 px-4 py-3 hover:bg-background">
              <span className="text-body font-semibold text-primary">{t(`sections.${section.key}`)}</span>
              <span className="text-table text-foreground-muted">{t(`sectionHints.${section.key}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
