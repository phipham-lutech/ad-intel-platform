import { useTranslation } from "react-i18next";

import { AdAccountsPanel } from "./AdAccountsPanel";
import { CredentialsPanel } from "./CredentialsPanel";
import { SettingsFrame, useCan, useStepUp } from "./form-kit";
import { LlmKeysPanel } from "./LlmKeysPanel";

export function ConnectionsPage() {
  const { t } = useTranslation("settingsConnections");
  const { allowed: canManage, readOnly } = useCan("connections.manage");
  const stepUp = useStepUp();
  return (
    <SettingsFrame title={t("title")} readOnlyNote={readOnly}>
      <LlmKeysPanel canManage={canManage} stepUp={stepUp} />
      <CredentialsPanel canManage={canManage} stepUp={stepUp} />
      <AdAccountsPanel canManage={canManage} />
      {stepUp.dialog}
    </SettingsFrame>
  );
}
