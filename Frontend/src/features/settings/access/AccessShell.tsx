import { Outlet } from "@tanstack/react-router";

import { SettingsShell } from "../connections/form-kit";

import { StepUpProvider } from "./StepUp";

export function AccessShell() {
  return (
    <StepUpProvider>
      <SettingsShell>
        <Outlet />
      </SettingsShell>
    </StepUpProvider>
  );
}
