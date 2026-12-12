import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithI18n } from "./test-utils";
import { ToastProvider, useToast } from "./Toast";

function Trigger({ kind, message }: { kind?: "info" | "success" | "error"; message: string }) {
  const { toast } = useToast();
  return (
    <button
      type="button"
      onClick={() => {
        toast(kind ? { message, kind } : { message });
      }}
    >
      Phát toast
    </button>
  );
}

const setup = (ui: React.ReactElement) => renderWithI18n(<ToastProvider>{ui}</ToastProvider>);

describe("Toast", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("announces a message politely and dismisses it after the timeout", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup(<Trigger message="Đã lưu quyền · đã ghi audit" />);
    await user.click(screen.getByRole("button", { name: "Phát toast" }));
    expect(screen.getByRole("status")).toHaveTextContent("Đã lưu quyền · đã ghi audit");
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(screen.queryByText("Đã lưu quyền · đã ghi audit")).not.toBeInTheDocument();
  });

  it("can be dismissed manually", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup(<Trigger message="Đã lưu" />);
    await user.click(screen.getByRole("button", { name: "Phát toast" }));
    await user.click(screen.getByRole("button", { name: "Đóng thông báo" }));
    expect(screen.queryByText("Đã lưu")).not.toBeInTheDocument();
  });

  it("stacks several toasts", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup(<Trigger message="Một" />);
    await user.click(screen.getByRole("button", { name: "Phát toast" }));
    await user.click(screen.getByRole("button", { name: "Phát toast" }));
    expect(screen.getAllByText("Một")).toHaveLength(2);
  });

  it("uses an assertive alert for errors and keeps them longer", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup(<Trigger kind="error" message="Không lưu được" />);
    await user.click(screen.getByRole("button", { name: "Phát toast" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Không lưu được");
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(screen.getByText("Không lưu được")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.queryByText("Không lưu được")).not.toBeInTheDocument();
  });

  it("pauses the timer while hovered", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup(<Trigger message="Giữ lại" />);
    await user.click(screen.getByRole("button", { name: "Phát toast" }));
    await user.hover(screen.getByText("Giữ lại"));
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText("Giữ lại")).toBeInTheDocument();
    await user.unhover(screen.getByText("Giữ lại"));
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(screen.queryByText("Giữ lại")).not.toBeInTheDocument();
  });

  it("throws a clear error outside the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderWithI18n(<Trigger message="x" />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});
