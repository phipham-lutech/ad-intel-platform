import { Outlet, useLocation } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { SETTINGS_SECTIONS, SettingsFrame } from "../connections/form-kit";

import { StepUpProvider } from "./StepUp";

export function AccessShell() {
  const { t } = useTranslation("settingsCommon");
  const pathname = useLocation({ select: (location) => location.pathname });
  const section = SETTINGS_SECTIONS.find((candidate) => pathname.startsWith(candidate.to));
  return (
    <StepUpProvider>
      <SettingsFrame title={section ? t(`sections.${section.key}`) : t("title")}>
        <Outlet />
      </SettingsFrame>
    </StepUpProvider>
  );
}
