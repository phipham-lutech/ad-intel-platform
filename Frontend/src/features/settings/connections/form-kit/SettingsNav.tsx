import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../../app/permissions";
import { cn } from "../../../../components/cn";

import { visibleGroups } from "./sections";

export function SettingsNav({ className }: { className?: string | undefined }) {
  const { t } = useTranslation("settingsCommon");
  const access = useAccess();
  return (
    <nav aria-label={t("navLabel")} className={cn("flex flex-col gap-[18px]", className)}>
      {visibleGroups(access.holds).map((group) => (
        <div key={group.key} role="group" aria-label={t(`groups.${group.key}`)}>
          <p aria-hidden="true" className="px-2.5 pb-1.5 text-label font-semibold text-foreground-muted">
            {t(`groups.${group.key}`)}
          </p>
          <ul className="flex flex-col gap-0.5">
            {group.sections.map((section) => {
              const Icon = section.icon;
              return (
                <li key={section.key}>
                  <Link
                    to={section.to}
                    className={cn(
                      "group flex h-9 items-center gap-2.5 rounded-control px-2.5 text-table font-medium",
                      "text-foreground hover:bg-wash",
                    )}
                    activeProps={{
                      className: "!bg-primary-soft !font-semibold !text-primary-soft-fg",
                      "aria-current": "page",
                    }}
                  >
                    <Icon
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="size-[18px] shrink-0 text-foreground-muted group-aria-[current=page]:text-primary"
                    />
                    <span className="min-w-0 truncate">{t(`sections.${section.key}`)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function SettingsNavSelect({ className }: { className?: string | undefined }) {
  const { t } = useTranslation("settingsCommon");
  const access = useAccess();
  const navigate = useNavigate();
  const id = useId();
  const pathname = useLocation({ select: (location) => location.pathname });
  const groups = visibleGroups(access.holds);
  const current = groups
    .flatMap((group) => group.sections)
    .find((section) => pathname === section.to || pathname.startsWith(`${section.to}/`));
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-label text-foreground-muted">
        {t("navLabel")}
      </label>
      <span className="relative flex">
        <select
          id={id}
          value={current?.to ?? ""}
          onChange={(event) => {
            void navigate({ to: event.target.value });
          }}
          className={cn(
            "h-control w-full cursor-pointer appearance-none truncate rounded-control border border-border-strong",
            "bg-surface pr-9 pl-3 text-body font-semibold text-foreground hover:border-border-hover",
          )}
        >
          {current ? null : <option value="">{t("choose")}</option>}
          {groups.map((group) => (
            <optgroup key={group.key} label={t(`groups.${group.key}`)}>
              {group.sections.map((section) => (
                <option key={section.key} value={section.to}>
                  {t(`sections.${section.key}`)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-foreground-muted"
        />
      </span>
    </div>
  );
}
