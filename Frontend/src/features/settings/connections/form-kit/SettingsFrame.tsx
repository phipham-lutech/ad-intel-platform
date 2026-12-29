import { useTranslation } from "react-i18next";

import { PageHeader } from "../../../../components/PageHeader";

import { SettingsNav, SettingsNavSelect } from "./SettingsNav";
import { SettingsPane } from "./SettingsPane";

import type { SettingsSectionKey } from "./sections";
import type { ReactNode } from "react";

export function SettingsShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation("settingsCommon");
  return (
    <div className="flex min-w-0 flex-1 flex-col lg:-mb-8">
      <PageHeader title={t("title")} />
      <div className="grid min-w-0 flex-1 lg:-ml-7 lg:grid-cols-[224px_minmax(0,1fr)]">
        <div className="border-r border-border max-lg:hidden">
          <SettingsNav className="sticky top-[var(--header-height)] pt-5 pr-3.5 pb-7 pl-5" />
        </div>
        <div className="flex min-w-0 flex-col gap-5 pt-5 lg:pb-8 lg:pl-7">
          <SettingsNavSelect className="lg:hidden" />
          {children}
        </div>
      </div>
    </div>
  );
}

interface SettingsFrameProps {
  section: SettingsSectionKey;
  actions?: ReactNode | undefined;
  readOnlyNote?: boolean | undefined;
  children: ReactNode;
}

export function SettingsFrame({ section, actions, readOnlyNote, children }: SettingsFrameProps) {
  return (
    <SettingsShell>
      <SettingsPane section={section} actions={actions} readOnlyNote={readOnlyNote}>
        {children}
      </SettingsPane>
    </SettingsShell>
  );
}
