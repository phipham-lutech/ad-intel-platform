import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithI18n } from "../../../components/test-utils";

import { CreativesPanel } from "./CreativesPanel";

import type { Schemas } from "../../../api/client";

const NONE = { value: null, pending: false };

const creative = (id: string, overrides: Partial<Schemas["CreativeRow"]> = {}): Schemas["CreativeRow"] => ({
  id,
  display_name: `Creative ${id}`,
  attributes: [],
  campaign_count: 1,
  cpm: NONE,
  ctr: NONE,
  first_delivery_date: null,
  hook_rate: NONE,
  impressions: NONE,
  ipm: NONE,
  kind: "video",
  label: "learning",
  last_delivery_date: null,
  platform_cpi: NONE,
  platform_installs: NONE,
  platform_only: false,
  platforms: ["meta"],
  score: "61",
  spend: "120",
  thumbnail_url: null,
  ...overrides,
});

describe("CreativesPanel", () => {
  it("drops metric columns that no Creative has figures for", () => {
    renderWithI18n(
      <CreativesPanel
        creatives={[
          creative("a", { ctr: { value: "0.024", pending: false } }),
          creative("b", { ctr: { value: "0.011", pending: false } }),
        ]}
      />,
    );
    expect(screen.getByRole("columnheader", { name: "Spend" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "CTR" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Impr" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Hook Rate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "IPM" })).not.toBeInTheDocument();
    expect(screen.queryByText("N/A")).not.toBeInTheDocument();
  });

  it("drops the Score column when no Creative has been scored", () => {
    renderWithI18n(<CreativesPanel creatives={[creative("a", { score: null }), creative("b", { score: null })]} />);
    expect(screen.queryByRole("columnheader", { name: "Score" })).not.toBeInTheDocument();
  });
});
