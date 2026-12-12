import { useTranslation } from "react-i18next";

import { SettingsFrame, useCan } from "../connections/form-kit";

import { AppsPanel } from "./AppsPanel";
import { UnmappedCampaignsPanel } from "./UnmappedCampaignsPanel";

export function AppsPage() {
  const { t } = useTranslation("settingsApps");
  const { allowed, readOnly } = useCan("connections.manage");
  return (
    <SettingsFrame title={t("title")} readOnlyNote={readOnly}>
      <AppsPanel canManage={allowed} />
      <UnmappedCampaignsPanel canManage={allowed} />
    </SettingsFrame>
  );
}
