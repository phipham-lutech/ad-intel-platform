import { useTranslation } from "react-i18next";

import { usePlatformName } from "../display";

interface PlatformInstallsText {
  label: string;
  header: string;
  tip: string;
  reason: string;
}

// The Campaign loads apart from its figures, so its Ad Platform can still be unknown when they are drawn.
export const usePlatformInstallsText = (platform: string | undefined): PlatformInstallsText => {
  const { t } = useTranslation("campaigns");
  const nameOf = usePlatformName();
  const name = platform === undefined ? t("drawer.delivery.anyPlatform") : nameOf(platform);
  return {
    label: t("drawer.delivery.platformInstalls", { platform: name }),
    header: t("drawer.table.platformInstalls", { platform: name }),
    tip: t("drawer.delivery.platformInstallsTip", { platform: name, context: platform ?? "" }),
    reason: t("drawer.delivery.pendingPlatformInstalls", { platform: name }),
  };
};
