import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../../app/permissions";
import { PageHeader } from "../../../../components/PageHeader";

import { visibleGroups, type SettingsGroup, type SettingsSection } from "./sections";

function HomeGroup({ group, sections }: { group: SettingsGroup["key"]; sections: readonly SettingsSection[] }) {
  const { t } = useTranslation("settingsCommon");
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <h2 id={titleId} className="pb-2 text-section">
        {t(`groups.${group}`)}
      </h2>
      <ul className="divide-y divide-border border-y border-border">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <li key={section.key}>
              <Link to={section.to} className="flex min-h-16 items-center gap-3 px-3 py-2.5 hover:bg-wash">
                <span className="grid size-10 shrink-0 place-items-center rounded-control bg-primary-soft text-primary">
                  <Icon aria-hidden="true" strokeWidth={1.75} className="size-5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body font-semibold">{t(`sections.${section.key}`)}</span>
                  <span className="text-table font-normal text-foreground-muted">
                    {t(`sectionHints.${section.key}`)}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-foreground-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SettingsHome() {
  const { t } = useTranslation("settingsCommon");
  const access = useAccess();
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title={t("title")} />
      <div className="grid gap-x-10 gap-y-7 xl:grid-cols-2">
        {visibleGroups(access.holds).map((group) => (
          <HomeGroup key={group.key} group={group.key} sections={group.sections} />
        ))}
      </div>
    </div>
  );
}
