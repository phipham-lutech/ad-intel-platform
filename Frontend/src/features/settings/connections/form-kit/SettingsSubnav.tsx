import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { cn } from "../../../../components/cn";

export type SettingsSectionKey = "connections" | "aiModels" | "apps" | "naming" | "formula" | "fx";

export const SETTINGS_SECTIONS = [
  { key: "connections", to: "/settings/connections" },
  { key: "aiModels", to: "/settings/ai-models" },
  { key: "apps", to: "/settings/apps" },
  { key: "naming", to: "/settings/naming" },
  { key: "formula", to: "/settings/formula" },
  { key: "fx", to: "/settings/fx" },
] as const;

export function SettingsSubnav() {
  const { t } = useTranslation("settingsCommon");
  return (
    <nav aria-label={t("navLabel")} className="-mx-1 overflow-x-auto border-b border-border">
      <ul className="flex min-w-max gap-1 px-1">
        {SETTINGS_SECTIONS.map((section) => (
          <li key={section.key}>
            <Link
              to={section.to}
              className={cn(
                "inline-flex h-10 items-center border-b-2 border-transparent px-2.5 text-table font-medium",
                "text-foreground-muted hover:text-foreground",
              )}
              activeProps={{ className: "!border-primary !text-primary", "aria-current": "page" }}
            >
              {t(`sections.${section.key}`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
