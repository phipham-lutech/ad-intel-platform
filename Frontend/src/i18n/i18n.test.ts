import { describe, expect, it } from "vitest";

import { i18n } from "./index";

describe("i18n", () => {
  it("defaults to Vietnamese", () => {
    expect(i18n.language).toBe("vi");
  });

  it("returns Vietnamese strings for sample keys", () => {
    expect(i18n.t("common:nav.overview")).toBe("Tổng quan");
    expect(i18n.t("common:nav.campaigns")).toBe("Chiến dịch");
  });

  it("keeps English metric terminology untouched", () => {
    expect(i18n.t("common:metric.roasD7")).toBe("ROAS D7");
    expect(i18n.t("common:metric.cpi")).toBe("CPI");
  });

  it("resolves namespaces from files under locales/vi", () => {
    expect(i18n.hasResourceBundle("vi", "common")).toBe(true);
  });
});
