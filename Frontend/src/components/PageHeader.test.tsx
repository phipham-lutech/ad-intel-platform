import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PageHeader } from "./PageHeader";
import { renderWithI18n } from "./test-utils";

describe("PageHeader", () => {
  it("renders the page title as the single h1", () => {
    renderWithI18n(<PageHeader title="Tổng quan" />);
    expect(screen.getByRole("heading", { level: 1, name: "Tổng quan" })).toBeInTheDocument();
  });

  it("renders meta items separated visually but not announced as separators", () => {
    renderWithI18n(<PageHeader title="Tổng quan" meta={["13/11 – 12/12/2026", "UTC+7", "USD"]} />);
    expect(screen.getByText("UTC+7")).toBeInTheDocument();
    expect(screen.getAllByText("·")).toHaveLength(2);
    for (const dot of screen.getAllByText("·")) expect(dot).toHaveAttribute("aria-hidden", "true");
  });

  it("renders a breadcrumb trail above the title", () => {
    renderWithI18n(<PageHeader title="BJ_AND_US_ROAS" breadcrumb={<a href="/campaigns">Campaigns</a>} />);
    expect(screen.getByRole("link", { name: "Campaigns" })).toBeInTheDocument();
  });

  it("renders actions on the right and truncates long titles with the full text in a title attribute", () => {
    const longTitle = "BJ_IOS_US_AEO_ASMR_v1_2026-11-12_broad-lookalike-1pct-payers-with-a-very-long-suffix-0001";
    renderWithI18n(<PageHeader title={longTitle} actions={<button type="button">Export</button>} />);
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveAttribute("title", longTitle);
    expect(heading).toHaveClass("truncate");
  });
});
