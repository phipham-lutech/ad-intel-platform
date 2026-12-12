import { Link, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { PageHeader } from "../../../components/PageHeader";

import { StepUpProvider } from "./StepUp";

export const ACCESS_SECTIONS = [
  { to: "/settings/users", labelKey: "shell.users" },
  { to: "/settings/roles", labelKey: "shell.roles" },
  { to: "/settings/security", labelKey: "shell.security" },
  { to: "/settings/audit", labelKey: "shell.audit" },
  { to: "/settings/api-keys", labelKey: "shell.apiKeys" },
] as const;

const LINK_STYLES = cn(
  "flex min-h-8 items-center rounded-control px-2.5 text-table font-medium whitespace-nowrap text-foreground-muted",
  "hover:bg-surface-muted hover:text-foreground",
  "data-[status=active]:bg-primary-soft data-[status=active]:text-primary-soft-fg",
);

export function AccessShell() {
  const { t } = useTranslation("settingsAccess");
  return (
    <StepUpProvider>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader title={t("shell.title")} />
        <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
          <nav aria-label={t("shell.navLabel")} className="shrink-0 lg:w-40">
            <ul className="flex gap-1 overflow-x-auto lg:flex-col">
              {ACCESS_SECTIONS.map((section) => (
                <li key={section.to}>
                  <Link to={section.to} className={LINK_STYLES} activeProps={{ "aria-current": "page" }}>
                    {t(section.labelKey)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="min-w-0 flex-1">
            <Outlet />
          </div>
        </div>
      </div>
    </StepUpProvider>
  );
}
