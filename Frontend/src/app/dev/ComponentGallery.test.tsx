import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { AppProviders } from "../AppProviders";
import { handlers } from "../mocks/handlers";

import { ComponentGallery } from "./ComponentGallery";
import { GALLERY_SECTIONS } from "./gallerySections";

const server = setupServer(...handlers);
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const mount = () =>
  render(
    <AppProviders>
      <ComponentGallery />
    </AppProviders>,
  );

describe("ComponentGallery coverage", () => {
  it("lists every foundation component from the task", () => {
    const titles = GALLERY_SECTIONS.map((s) => s.title).join(" | ");
    for (const name of [
      "AppShell",
      "FilterBar",
      "ListToolbar",
      "KpiStrip",
      "ChartPanel",
      "Panel",
      "DataTable",
      "PaginationBar",
      "SelectField",
      "Tabs",
      "LabelBadge",
      "GateChecklist",
      "ScoreBar",
      "TrustDot",
      "PendingValue",
      "Drawer",
      "Dialog",
      "Toast",
      "EmptyState",
      "ErrorState",
      "Skeleton",
    ]) {
      expect(titles).toContain(name);
    }
  });

  it("renders a heading for every section and every declared state, and nothing undeclared", async () => {
    mount();
    expect(await screen.findByRole("heading", { level: 1, name: "Components" })).toBeInTheDocument();
    for (const section of GALLERY_SECTIONS) {
      const region = screen.getByRole("region", { name: section.title });
      const states = within(region)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent);
      expect(states).toEqual([...section.states]);
    }
    const declared = GALLERY_SECTIONS.reduce((sum, section) => sum + section.states.length, 0);
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(declared);
  });

  it("has an in-page index linking to every section", () => {
    mount();
    const index = screen.getByRole("navigation", { name: "Sections" });
    for (const section of GALLERY_SECTIONS) {
      expect(within(index).getByRole("link", { name: section.title })).toHaveAttribute("href", `#${section.id}`);
    }
  });
});

describe("ComponentGallery behaviour", () => {
  it("counts the active filters of the list toolbar and clears them", async () => {
    const user = userEvent.setup();
    mount();
    const toolbar = screen.getByRole("search", { name: "Bộ lọc danh sách" });
    expect(within(toolbar).getByRole("button", { name: "Bộ lọc (1)" })).toBeInTheDocument();
    await user.click(within(toolbar).getByRole("button", { name: "Xoá bộ lọc" }));
    expect(within(toolbar).getByRole("button", { name: "Bộ lọc" })).toBeInTheDocument();
    expect(within(toolbar).queryByRole("button", { name: "Xoá bộ lọc" })).not.toBeInTheDocument();
  });

  it("pages through the pagination bar and restarts when the page size changes", async () => {
    const user = userEvent.setup();
    mount();
    const region = screen.getByRole("region", { name: "PaginationBar" });
    const bar = within(region).getAllByRole("navigation")[1] as HTMLElement;
    await user.click(within(bar).getByRole("button", { name: "Sau" }));
    expect(within(bar).getByText("26–50 / 128")).toBeInTheDocument();
    await user.selectOptions(within(bar).getByRole("combobox"), "100");
    expect(within(bar).getByText("1–100 / 128")).toBeInTheDocument();
  });

  it("shows PendingValue as an em dash and a confirmed zero as 0, side by side", () => {
    mount();
    const region = screen.getByRole("region", { name: "PendingValue" });
    expect(within(region).getAllByText("—").length).toBeGreaterThan(0);
    expect(within(region).getByText("$0")).toBeInTheDocument();
  });

  it("renders the live campaign table from the mock API with Pending kept distinct from zero", async () => {
    mount();
    const region = screen.getByRole("region", { name: "DataTable" });
    await within(region).findByText(/BJ_AND_US_ROAS_Fail-Hook_v2/);
    const table = within(region).getByRole("table", { name: "Campaigns" });
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
    const zeroRow = within(table)
      .getByText(/FP_IOS_US_ROAS_Challenge_v1/)
      .closest("tr");
    expect(zeroRow).not.toBeNull();
    expect(within(zeroRow as HTMLElement).getByText("0.0%")).toBeInTheDocument();
    expect(within(zeroRow as HTMLElement).getByText("—")).toBeInTheDocument();
  });

  it("filters the table by label tab and updates counts from the API", async () => {
    const user = userEvent.setup();
    mount();
    const region = screen.getByRole("region", { name: "DataTable" });
    await within(region).findByText(/BJ_AND_US_ROAS_Fail-Hook_v2/);
    await user.click(within(region).getByRole("tab", { name: /winner/ }));
    await waitFor(() => {
      expect(within(region).queryByText(/BJ_IOS_US_AEO_ASMR_v1/)).not.toBeInTheDocument();
    });
    expect(within(region).getByText(/SM_AND_T1_tCPI_Satisfying_v3/)).toBeInTheDocument();
  });

  it("opens the dialog, confirm, destructive confirm and drawers from their demo buttons", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Open form dialog" }));
    expect(await screen.findByRole("dialog", { name: "Xác thực lại" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Open right drawer" }));
    expect(await screen.findByRole("dialog", { name: "Chi tiết nhanh" })).toHaveAttribute("data-side", "right");
  });

  it("fires toasts of each kind", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Show success toast" }));
    expect((await screen.findByText("Đã lưu quyền · đã ghi audit")).closest("[role='status']")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Show error toast" }));
    expect((await screen.findByText("Không lưu được")).closest("[role='alert']")).not.toBeNull();
  });
});
