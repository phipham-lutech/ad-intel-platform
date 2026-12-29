import { useTranslation } from "react-i18next";

import type { SettingsSectionKey } from "./sections";
import type { ReactNode } from "react";

interface SettingsPaneProps {
  section: SettingsSectionKey;
  actions?: ReactNode | undefined;
  readOnlyNote?: boolean | undefined;
  children: ReactNode;
}

export function SettingsPane({ section, actions, readOnlyNote = false, children }: SettingsPaneProps) {
  const { t } = useTranslation("settingsCommon");
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex min-h-[42px] flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-[20px] leading-7 font-bold">{t(`sections.${section}`)}</h2>
          <p className="mt-0.5 text-table font-normal text-foreground-muted">{t(`sectionHints.${section}`)}</p>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 max-sm:w-full">{actions}</div> : null}
      </header>
      {readOnlyNote ? (
        <p role="note" className="rounded-control bg-surface-muted px-3 py-2 text-table text-foreground-muted">
          {t("noPermission")}
        </p>
      ) : null}
      {children}
    </div>
  );
}
