import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../../components/cn";

export const SETTINGS_SECTIONS = [
  { key: "connections", to: "/settings/connections" },
  { key: "aiModels", to: "/settings/ai-models" },
  { key: "apps", to: "/settings/apps" },
  { key: "naming", to: "/settings/naming" },
  { key: "formula", to: "/settings/formula" },
  { key: "fx", to: "/settings/fx" },
  { key: "users", to: "/settings/users" },
  { key: "roles", to: "/settings/roles" },
  { key: "security", to: "/settings/security" },
  { key: "audit", to: "/settings/audit" },
  { key: "apiKeys", to: "/settings/api-keys" },
] as const;

export function SettingsSubnav() {
  const { t } = useTranslation("settingsCommon");
  const nav = useRef<HTMLElement>(null);
  const pathname = useLocation({ select: (location) => location.pathname });
  // The bar scrolls sideways when it does not fit, so the current section may start out of view. The web font widens
  // the labels when it arrives, so the position is set again once fonts are ready.
  useEffect(() => {
    const showCurrent = (): void => {
      nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    };
    showCurrent();
    if ("fonts" in document) void document.fonts.ready.then(showCurrent);
  }, [pathname]);
  return (
    <nav ref={nav} aria-label={t("navLabel")} className="-mx-1 overflow-x-auto border-b border-border">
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
