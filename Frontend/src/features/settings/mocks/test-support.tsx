import { RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";

import { AppProviders } from "../../../app/AppProviders";
import { handlers } from "../../../app/mocks/handlers";
import { createAppRouter } from "../../../app/router";

import { createSettingsMock } from "./handlers";

import type { SettingsMock } from "./handlers";
import type userEvent from "@testing-library/user-event";

export interface SettingsHarness {
  server: ReturnType<typeof setupServer>;
  mock: () => SettingsMock;
}

export const setupSettingsServer = (): SettingsHarness => {
  const server = setupServer(...handlers);
  let current: SettingsMock = createSettingsMock();
  beforeAll(() => {
    server.listen({ onUnhandledFrame: "error" });
  });
  beforeEach(() => {
    current = createSettingsMock();
    server.use(...current.handlers);
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });
  return { server, mock: () => current };
};

export const mountSettings = async (path: string): Promise<void> => {
  const router = createAppRouter({ initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await screen.findByRole("main");
};

export const confirmStepUp = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  const dialog = await screen.findByRole("dialog", { name: "Xác thực lại" });
  await user.type(within(dialog).getByLabelText("Mật khẩu"), "correct horse");
  await user.click(within(dialog).getByRole("button", { name: "Xác thực" }));
};

export const SLOW_QUERY_MS = 4000;
