import { useTranslation } from "react-i18next";

import { PageHeader } from "../../../../components/PageHeader";

import { SettingsSubnav } from "./SettingsSubnav";

import type { ReactNode } from "react";

interface SettingsFrameProps {
  title: string;
  actions?: ReactNode | undefined;
  readOnlyNote?: boolean | undefined;
  children: ReactNode;
}

export function SettingsFrame({ title, actions, readOnlyNote = false, children }: SettingsFrameProps) {
  const { t } = useTranslation("settingsCommon");
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title={title} breadcrumb={t("title")} actions={actions} />
      <SettingsSubnav />
      {readOnlyNote ? (
        <p role="note" className="rounded-control bg-surface-muted px-3 py-2 text-table text-foreground-muted">
          {t("noPermission")}
        </p>
      ) : null}
      {children}
    </div>
  );
}
