import { SettingsFrame, useCan } from "../connections/form-kit";

import { AppsPanel } from "./AppsPanel";
import { UnmappedCampaignsPanel } from "./UnmappedCampaignsPanel";

export function AppsPage() {
  const { allowed, readOnly } = useCan("connections.manage");
  return (
    <SettingsFrame section="apps" readOnlyNote={readOnly}>
      <AppsPanel canManage={allowed} />
      <UnmappedCampaignsPanel canManage={allowed} />
    </SettingsFrame>
  );
}
