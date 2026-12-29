import { RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { AppProviders } from "../../../app/AppProviders";
import { createAppRouter } from "../../../app/router";

import { installAccessServer } from "./server";
import { signedInAs } from "./test-utils";

const backend = installAccessServer();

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
    ["/settings/users", "Users", () => screen.findByRole("table", { name: "Danh sách user" })],
    ["/settings/teams", "Nhóm", () => screen.findByRole("region", { name: "Puzzle" })],
    ["/settings/roles", "Roles", () => screen.findByRole("list", { name: "Role hệ thống" })],
    ["/settings/security", "Bảo mật", () => screen.findByLabelText("Session idle (phút)")],
    ["/settings/audit", "Audit", () => screen.findByRole("table", { name: "Audit log" })],
    ["/settings/api-keys", "API keys", () => screen.findByRole("table", { name: "Danh sách API key" })],
  ])("serves %s inside the settings shell", async (path, title, findContent) => {
    await mount(path);
    expect(await screen.findByRole("heading", { level: 1, name: "Cài đặt" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: title })).toBeInTheDocument();
    const nav = within(screen.getByRole("navigation", { name: "Mục cài đặt" }));
    await waitFor(() => {
      expect(nav.getAllByRole("link")).toHaveLength(12);
    });
    expect(nav.getAllByRole("group")).toHaveLength(4);
    expect(await findContent()).toBeInTheDocument();
  });

  it("hides the sections, and the groups, that the user may not open", async () => {
    backend.server.use(signedInAs({ role_level: "leader", permissions: ["users.view", "teams.view", "fx.view"] }));
    await mount("/settings/users");
    const nav = within(await screen.findByRole("navigation", { name: "Mục cài đặt" }));
    await waitFor(() => {
      expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(["Tỷ giá FX", "Users", "Nhóm"]);
    });
    expect(nav.getAllByRole("group")).toHaveLength(2);
    const select = within(screen.getByRole("combobox", { name: "Mục cài đặt" }));
    expect(select.getAllByRole("option").map((option) => option.textContent)).toEqual(["Tỷ giá FX", "Users", "Nhóm"]);
  });

  it("switches section from the select used on small screens", async () => {
    const user = userEvent.setup();
    const router = await mount("/settings/users");
    const select = await screen.findByRole("combobox", { name: "Mục cài đặt" });
    await waitFor(() => {
      expect(select).toHaveValue("/settings/users");
    });
    await user.selectOptions(select, "Audit");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/settings/audit");
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Audit" })).toBeInTheDocument();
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
    expect(await screen.findByRole("heading", { level: 2, name: "Roles" })).toBeInTheDocument();
    const nav = (): HTMLElement => screen.getByRole("navigation", { name: "Mục cài đặt" });
    await user.click(within(nav()).getByRole("link", { name: "Kết nối" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Kết nối" })).toBeInTheDocument();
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
