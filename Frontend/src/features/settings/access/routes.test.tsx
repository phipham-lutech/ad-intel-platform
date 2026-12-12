import { RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { AppProviders } from "../../../app/AppProviders";
import { createAppRouter } from "../../../app/router";

import { installAccessServer } from "./server";

installAccessServer();

const mount = async (url: string) => {
  const router = createAppRouter({ initialEntries: [url] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await screen.findByRole("main");
  return router;
};

describe("settings access routes", () => {
  it.each([
    ["/settings/users", "Users"],
    ["/settings/roles", "Roles"],
    ["/settings/security", "Bảo mật"],
    ["/settings/audit", "Audit"],
    ["/settings/api-keys", "API keys"],
  ])("serves %s inside the settings shell", async (path, name) => {
    await mount(path);
    expect(await screen.findByRole("heading", { level: 1, name: "Cài đặt" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Mục cài đặt" });
    expect(within(nav).getAllByRole("link")).toHaveLength(5);
    expect(await screen.findByRole("heading", { level: 2, name })).toBeInTheDocument();
  });

  it("marks the current section and navigates between sections without a reload", async () => {
    const user = userEvent.setup();
    const router = await mount("/settings/users");
    const nav = screen.getByRole("navigation", { name: "Mục cài đặt" });
    expect(within(nav).getByRole("link", { name: "Users" })).toHaveAttribute("aria-current", "page");
    await user.click(within(nav).getByRole("link", { name: "Audit" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/settings/audit");
    });
    expect(within(nav).getByRole("link", { name: "Audit" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Users" })).not.toHaveAttribute("aria-current");
  });

  it("keeps the Settings item highlighted in the sidebar on a section page", async () => {
    await mount("/settings/roles");
    const footer = screen.getAllByRole("navigation", { name: "Cài đặt" })[0] as HTMLElement;
    expect(within(footer).getByRole("link", { name: /Cài đặt/ })).toHaveAttribute("aria-current", "page");
  });
});
