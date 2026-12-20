import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { confirmStepUp, mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

describe("settings formula versions", () => {
  it("lists versions with status, scope and the immutability note", async () => {
    await mountSettings("/settings/formula");
    const table = await screen.findByRole("table", { name: "Các Formula Version" });
    expect(await within(table).findByText("Mặc định (mọi App)")).toBeInTheDocument();
    expect(within(table).getByText("Đang dùng")).toBeInTheDocument();
    expect(within(table).getByText("Nháp")).toBeInTheDocument();
    expect(screen.getByText(/Version đã tạo không bị sửa/)).toBeInTheDocument();
  });

  it("shows an error state with retry when versions fail to load", async () => {
    harness.server.use(
      http.get("*/api/v1/formula-versions", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings("/settings/formula");
    const alert = await screen.findByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("blocks a draft whose weights do not sum to 1 and reports the sum", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    const rev = within(drawer).getByLabelText("Revenue (S_rev)");
    await user.clear(rev);
    await user.type(rev, "0.40");
    expect(within(drawer).getByText(/Tổng hiện tại: 1.05/)).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    expect(await within(drawer).findByText(/Tổng trọng số phải bằng 1.00 \(đang là 1.05\)/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Xác thực lại" })).not.toBeInTheDocument();
  });

  it("validates thresholds inline", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    const coverage = within(drawer).getByLabelText("Coverage tối thiểu (%)");
    await user.clear(coverage);
    await user.type(coverage, "150");
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    expect(within(drawer).getByText("Nhập số từ 0 đến 100")).toBeInTheDocument();
  });

  it("saves a new draft behind step-up without touching existing versions", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    await user.selectOptions(within(drawer).getByLabelText("App"), "Block Jewel Puzzle");
    const spend = within(drawer).getByLabelText("Spend tối thiểu (USD)");
    await user.clear(spend);
    await user.type(spend, "3500");
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã lưu bản nháp Formula Version")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Các Formula Version" });
    await waitFor(() => {
      expect(within(table).getAllByText("Nháp")).toHaveLength(2);
    });
    expect(within(table).getAllByText("Đang dùng")).toHaveLength(1);
    expect(within(table).getByText(/\$3500/)).toBeInTheDocument();
  });

  it("activates a draft after confirmation", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: /Kích hoạt version/ }));
    const confirm = await screen.findByRole("dialog", { name: "Kích hoạt Formula Version" });
    await user.click(within(confirm).getByRole("button", { name: "Kích hoạt" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã kích hoạt Formula Version")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Các Formula Version" });
    await waitFor(() => {
      expect(within(table).queryByText("Nháp")).not.toBeInTheDocument();
    });
    expect(within(table).getAllByText("Đang dùng")).toHaveLength(2);
  });

  it("does not ask for step-up twice while the grant is still valid", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    let drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    await user.selectOptions(within(drawer).getByLabelText("App"), "Block Jewel Puzzle");
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    await confirmStepUp(user);
    await screen.findByText("Đã lưu bản nháp Formula Version");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Tạo Formula Version mới" })).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Tạo version mới" }));
    drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    await user.selectOptions(within(drawer).getByLabelText("App"), "Block Jewel Puzzle");
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    await waitFor(() => {
      expect(screen.getAllByText("Đã lưu bản nháp Formula Version").length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole("dialog", { name: "Xác thực lại" })).not.toBeInTheDocument();
  });

  it("shows a wrong step-up password inline and keeps the dialog open", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    await user.selectOptions(within(drawer).getByLabelText("App"), "Block Jewel Puzzle");
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    const stepUp = await screen.findByRole("dialog", { name: "Xác thực lại" });
    await user.type(within(stepUp).getByLabelText("Mật khẩu"), "wrong");
    await user.click(within(stepUp).getByRole("button", { name: "Xác thực" }));
    expect(await within(stepUp).findByText(/Chưa xác thực được/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Xác thực lại" })).toBeInTheDocument();
  });

  it("requires an App and sends its OS instead of an all-App scope", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    expect(within(drawer).getByText("Chọn App áp dụng")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Xác thực lại" })).not.toBeInTheDocument();
  });

  it("saves the default of an OS for every App once an OS is chosen", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/formula");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Formula Version mới" });
    const appSelect = within(drawer).getByLabelText("App");
    await user.selectOptions(appSelect, "Mọi App (mặc định theo OS)");
    expect(within(drawer).getByLabelText("OS")).toBeEnabled();
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    expect(within(drawer).getByText("Chọn OS áp dụng")).toBeInTheDocument();
    await user.selectOptions(within(drawer).getByLabelText("OS"), "iOS");
    await user.click(within(drawer).getByRole("button", { name: "Lưu bản nháp" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã lưu bản nháp Formula Version")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Các Formula Version" });
    expect(await within(table).findByText("Mặc định · iOS")).toBeInTheDocument();
  });
});
