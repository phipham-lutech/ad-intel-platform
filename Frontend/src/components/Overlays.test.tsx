import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./Button";
import { ConfirmDialog, Dialog } from "./Dialog";
import { Drawer } from "./Drawer";
import { renderWithI18n } from "./test-utils";

function DialogHarness({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Mở
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          onOpenChange?.(next);
        }}
        title="Xác thực lại"
        description="Nhập mật khẩu để tiếp tục"
        footer={<Button variant="secondary">Hủy</Button>}
      >
        <label>
          Mật khẩu
          <input type="password" />
        </label>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  it("opens as a modal dialog named by its title and described by its description", async () => {
    const user = userEvent.setup();
    renderWithI18n(<DialogHarness />);
    await user.click(screen.getByRole("button", { name: "Mở" }));
    const dialog = await screen.findByRole("dialog", { name: "Xác thực lại" });
    expect(dialog).toHaveAccessibleDescription("Nhập mật khẩu để tiếp tục");
    expect(screen.getByLabelText("Mật khẩu")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hủy" })).toBeInTheDocument();
  });

  it("closes with Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithI18n(<DialogHarness onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Mở" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button", { name: "Mở" })).toHaveFocus();
  });

  it("closes from the labelled close button", async () => {
    const user = userEvent.setup();
    renderWithI18n(<DialogHarness />);
    await user.click(screen.getByRole("button", { name: "Mở" }));
    await user.click(await screen.findByRole("button", { name: "Đóng" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("keeps Tab focus inside the dialog", async () => {
    const user = userEvent.setup();
    renderWithI18n(<DialogHarness />);
    await user.click(screen.getByRole("button", { name: "Mở" }));
    const dialog = await screen.findByRole("dialog");
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });
});

describe("ConfirmDialog", () => {
  it("runs onConfirm and onCancel", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    renderWithI18n(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Release Anomaly Hold"
        description="Dữ liệu sẽ được ghi vào fact"
        confirmLabel="Release"
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Release" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Hủy" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("uses the destructive variant and blocks double submit while loading", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    renderWithI18n(
      <ConfirmDialog
        open
        onOpenChange={() => undefined}
        title="Xóa"
        confirmLabel="Xóa"
        destructive
        loading
        onConfirm={onConfirm}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Xóa" });
    expect(confirm).toHaveAttribute("data-variant", "destructive");
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("Drawer", () => {
  it("opens as a dialog from the right with a title and content", async () => {
    renderWithI18n(
      <Drawer open onOpenChange={() => undefined} title="Chi tiết nhanh">
        <p>Nội dung</p>
      </Drawer>,
    );
    const drawer = await screen.findByRole("dialog", { name: "Chi tiết nhanh" });
    expect(drawer).toHaveAttribute("data-side", "right");
    expect(screen.getByText("Nội dung")).toBeInTheDocument();
  });

  it("can slide in from the left for mobile navigation", async () => {
    renderWithI18n(
      <Drawer open onOpenChange={() => undefined} title="Menu" side="left">
        <nav>x</nav>
      </Drawer>,
    );
    expect(await screen.findByRole("dialog", { name: "Menu" })).toHaveAttribute("data-side", "left");
  });

  it("closes with Escape and the close button", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithI18n(
      <Drawer open onOpenChange={onOpenChange} title="Chi tiết nhanh">
        <p>Nội dung</p>
      </Drawer>,
    );
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Đóng" }));
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  it("can drop the body padding so embedded content controls its own spacing", async () => {
    renderWithI18n(
      <Drawer open onOpenChange={() => undefined} title="Menu" flush>
        <p>Nội dung</p>
      </Drawer>,
    );
    await screen.findByRole("dialog");
    expect(screen.getByText("Nội dung").parentElement).toHaveClass("p-0");
  });

  it("renders nothing while closed", () => {
    renderWithI18n(
      <Drawer open={false} onOpenChange={() => undefined} title="Chi tiết nhanh">
        <p>Nội dung</p>
      </Drawer>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
