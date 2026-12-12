import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";
import { renderWithI18n } from "./test-utils";

describe("EmptyState", () => {
  it("shows the default title and an optional description and action", () => {
    renderWithI18n(<EmptyState description="Đổi bộ lọc App / OS" action={<Button>Xóa lọc</Button>} />);
    expect(screen.getByText("Chưa có dữ liệu")).toBeInTheDocument();
    expect(screen.getByText("Đổi bộ lọc App / OS")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Xóa lọc" })).toBeInTheDocument();
  });

  it("accepts a custom title", () => {
    renderWithI18n(<EmptyState title="Không có campaign" />);
    expect(screen.getByText("Không có campaign")).toBeInTheDocument();
    expect(screen.queryByText("Chưa có dữ liệu")).not.toBeInTheDocument();
  });
});

describe("ErrorState", () => {
  it("announces the error to assistive technology", () => {
    renderWithI18n(<ErrorState code="UPSTREAM_TIMEOUT" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Đã xảy ra lỗi");
    expect(screen.getByText("UPSTREAM_TIMEOUT")).toBeInTheDocument();
  });

  it("hides the retry button without a handler", () => {
    renderWithI18n(<ErrorState />);
    expect(screen.queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });

  it("calls onRetry when the retry button is pressed", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderWithI18n(<ErrorState onRetry={onRetry} />);
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("Skeleton", () => {
  it("is hidden from assistive technology and respects reduced motion", () => {
    renderWithI18n(<Skeleton data-testid="sk" className="h-4 w-24" />);
    const el = screen.getByTestId("sk");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el).toHaveClass("motion-safe:animate-pulse");
    expect(el).toHaveClass("h-4", "w-24");
  });
});

describe("Button", () => {
  it("renders the primary variant by default and fires onClick", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderWithI18n(<Button onClick={onClick}>Lưu</Button>);
    const button = screen.getByRole("button", { name: "Lưu" });
    expect(button).toHaveAttribute("type", "button");
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each(["primary", "secondary", "ghost", "destructive"] as const)("renders the %s variant", (variant) => {
    renderWithI18n(<Button variant={variant}>Nút</Button>);
    expect(screen.getByRole("button", { name: "Nút" })).toHaveAttribute("data-variant", variant);
  });

  it("does not fire onClick when disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderWithI18n(
      <Button disabled onClick={onClick}>
        Lưu
      </Button>,
    );
    await user.click(screen.getByRole("button", { name: "Lưu" }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("blocks interaction and exposes busy state while loading", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderWithI18n(
      <Button loading onClick={onClick}>
        Lưu
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Lưu" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});
