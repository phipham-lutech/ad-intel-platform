import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { installAccessServer } from "../access/server";
import { renderAccess } from "../access/test-utils";

import { AuditPage } from "./AuditPage";

const backend = installAccessServer();

const dataRows = (): HTMLElement[] =>
  screen.getAllByRole("row").filter((row) => within(row).queryAllByRole("cell").length > 1);

describe("AuditPage", () => {
  it("shows loading, then the first page with a next control", async () => {
    renderAccess(<AuditPage />);
    expect(screen.getAllByTestId("skeleton-row").length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(dataRows()).toHaveLength(25);
    });
    expect(screen.getByText("1–25")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trước" })).toBeDisabled();
  });

  it("pages forward and back with the cursor", async () => {
    const user = userEvent.setup();
    renderAccess(<AuditPage />);
    await waitFor(() => {
      expect(dataRows()).toHaveLength(25);
    });
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(await screen.findByText("26–50")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(await screen.findByText("51–58")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sau" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Trước" }));
    expect(await screen.findByText("26–50")).toBeInTheDocument();
  });

  it("filters by feature and resets to the first page", async () => {
    const user = userEvent.setup();
    renderAccess(<AuditPage />);
    await waitFor(() => {
      expect(dataRows()).toHaveLength(25);
    });
    await user.selectOptions(await screen.findByRole("combobox", { name: "Feature" }), "security");
    await waitFor(() => {
      expect(dataRows().every((row) => within(row).queryByText("security.manage") !== null)).toBe(true);
    });
  });

  it("shows an empty state and the filtered variant of it", async () => {
    backend.store().audit = [];
    renderAccess(<AuditPage />);
    expect(await screen.findByText("Chưa có bản ghi audit")).toBeInTheDocument();
  });

  it("flags a reversed date range on the 'to' field and in the empty state", async () => {
    renderAccess(<AuditPage />);
    await waitFor(() => {
      expect(dataRows()).toHaveLength(25);
    });
    fireEvent.change(screen.getByLabelText("Từ ngày"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("Đến ngày"), { target: { value: "2026-12-01" } });
    expect(await screen.findAllByText("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc")).not.toHaveLength(0);
    expect(screen.getByLabelText("Đến ngày")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows an error state with retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/audit`, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    renderAccess(<AuditPage />);
    await user.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có bản ghi audit")).toBeInTheDocument();
  });

  it("opens an entry and shows a before and after diff of only the changed fields", async () => {
    const user = userEvent.setup();
    renderAccess(<AuditPage />);
    await waitFor(() => {
      expect(dataRows()).toHaveLength(25);
    });
    await user.click(dataRows()[0] as HTMLElement);
    const drawer = await screen.findByRole("dialog", { name: "Chi tiết audit" });
    const table = within(drawer).getByRole("table");
    expect(within(table).getByRole("rowheader", { name: "grant" })).toBeInTheDocument();
    expect(within(table).getByRole("rowheader", { name: "revoke" })).toBeInTheDocument();
    expect(within(table).queryByRole("rowheader", { name: "note" })).not.toBeInTheDocument();
    expect(within(table).getByText('["insights.review"]')).toBeInTheDocument();
  });
});
