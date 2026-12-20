import { describe, expect, it } from "vitest";

import { buildCountryReport } from "../mocks/countries";
import { findCampaign } from "../mocks/detail";

import { rankCountries } from "./countryRank";

import type { CountryReport } from "../api";

type Row = CountryReport["rows"][number];

const PENDING = { pending: true, value: null } as const;
const known = (value: string) => ({ pending: false, value });

describe("rankCountries", () => {
  const campaign = findCampaign("5e9d0c00-0000-4000-8000-000000000001");
  if (campaign === undefined) throw new Error("missing fixture campaign");
  const base = buildCountryReport(campaign).rows[0] as Row;
  const row = (country_code: string, spend: Row["spend"], installs: string): Row => ({
    ...base,
    country_code,
    spend,
    installs: known(installs),
  });

  it("puts countries with a Spend first, high to low, and the pending ones after by Installs", () => {
    const ranked = rankCountries([
      row("US", PENDING, "693"),
      row("ZA", PENDING, "455"),
      row("IN", known("14"), "12"),
      row("PH", known("13"), "25"),
    ]);
    expect(ranked.map((item) => item.country_code)).toEqual(["IN", "PH", "US", "ZA"]);
  });

  it("does not change the rows it is given", () => {
    const rows = [row("US", PENDING, "1"), row("IN", known("14"), "1")];
    rankCountries(rows);
    expect(rows.map((item) => item.country_code)).toEqual(["US", "IN"]);
  });
});
