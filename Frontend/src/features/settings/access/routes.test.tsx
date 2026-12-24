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
    ["/settings/users", "Users", "Danh sách user"],
    ["/settings/roles", "Roles", "Danh sách role"],
    ["/settings/security", "Bảo mật", "Đăng nhập và session"],
    ["/settings/audit", "Audit", "Audit log"],
    ["/settings/api-keys", "API keys", "Danh sách API key"],
  ])("serves %s inside the settings shell", async (path, title, panel) => {
    await mount(path);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Mục cài đặt" });
    expect(within(nav).getAllByRole("link")).toHaveLength(11);
    expect(await screen.findByRole("heading", { level: 2, name: panel })).toBeInTheDocument();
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

  it("reaches Roles from the Settings home and from a connections page", async () => {
    const user = userEvent.setup();
    const router = await mount("/settings");
    await user.click(await screen.findByRole("link", { name: /^Roles/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Roles" })).toBeInTheDocument();
    const nav = (): HTMLElement => screen.getByRole("navigation", { name: "Mục cài đặt" });
    await user.click(within(nav()).getByRole("link", { name: "Kết nối" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Kết nối" })).toBeInTheDocument();
    await user.click(within(nav()).getByRole("link", { name: "Roles" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/settings/roles");
    });
  });

  it("keeps the Settings item highlighted in the sidebar on a section page", async () => {
    await mount("/settings/roles");
    const system = screen.getAllByRole("group", { name: "Hệ thống" })[0] as HTMLElement;
    expect(within(system).getByRole("link", { name: /Cài đặt/ })).toHaveAttribute("aria-current", "page");
  });
});
