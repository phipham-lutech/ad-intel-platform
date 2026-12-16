import { AdjustPlatformError } from "./errors";
import { parseAdjustReport, parseAdjustSkan } from "./report";

const OPTIONS = { cohortDays: [0, 7] };

function baseRow(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    day: "2026-12-10",
    app_token: "abc123def456",
    os_name: "Android",
    campaign_id_network: "120001",
    creative_id_network: "9001",
    installs: "42",
    clicks: "1000",
    impressions: "50000",
    ad_revenue: "1.25",
    ad_revenue_total_d0: "3.5",
    revenue_total_d0: "0",
    subscription_revenue_total_d0: "0.00",
    ad_revenue_total_d7: "10",
    revenue_total_d7: "4.99",
    subscription_revenue_total_d7: "0",
    ...extra,
  };
}

function withoutKeys(row: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  const copy = { ...row };
  for (const key of keys) Reflect.deleteProperty(copy, key);
  return copy;
}

function failureOf(run: () => unknown): AdjustPlatformError {
  try {
    run();
  } catch (error) {
    if (error instanceof AdjustPlatformError) return error;
    throw error;
  }
  throw new Error("phải ném AdjustPlatformError");
}

describe("parseAdjustReport", () => {
  it("chuẩn hóa dòng Adjust thành tên cột nội bộ, số là chuỗi thập phân", () => {
    const [row] = parseAdjustReport({ rows: [baseRow()] }, OPTIONS);
    expect(row).toEqual({
      day: "2026-12-10",
      app_token: "abc123def456",
      os_name: "android",
      campaign_id_network: "120001",
      creative_id_network: "9001",
      country_code: null,
      attributed_installs: "42",
      mmp_clicks: "1000",
      mmp_impressions: "50000",
      active_ad_rev: "1.25",
      cohort: {
        d0: { ad_rev: "3.5", iap_rev: "0", sub_rev: "0.00" },
        d7: { ad_rev: "10", iap_rev: "4.99", sub_rev: "0" },
      },
    });
  });

  it("attributed_installs thiếu hoặc null ⇒ null (Pending)", () => {
    const [missing, nulled, blank] = parseAdjustReport(
      {
        rows: [withoutKeys(baseRow(), "installs"), baseRow({ installs: null }), baseRow({ installs: "" })],
      },
      OPTIONS,
    );
    expect(missing?.attributed_installs).toBeNull();
    expect(nulled?.attributed_installs).toBeNull();
    expect(blank?.attributed_installs).toBeNull();
  });

  it("attributed_installs bằng 0 ⇒ '0' (Zero), dù Adjust trả chuỗi hay số", () => {
    const [text, num] = parseAdjustReport({ rows: [baseRow({ installs: "0" }), baseRow({ installs: 0 })] }, OPTIONS);
    expect(text?.attributed_installs).toBe("0");
    expect(num?.attributed_installs).toBe("0");
  });

  it("số JSON thành chuỗi thập phân, kể cả dạng mũ", () => {
    const [row] = parseAdjustReport({ rows: [baseRow({ ad_revenue: 12.5, clicks: 3, impressions: 1e-7 })] }, OPTIONS);
    expect(row?.active_ad_rev).toBe("12.5");
    expect(row?.mmp_clicks).toBe("3");
    expect(row?.mmp_impressions).toBe("0.0000001");
  });

  it("doanh thu âm (hoàn tiền) giữ dấu, cả chuỗi lẫn số", () => {
    const [row] = parseAdjustReport({ rows: [baseRow({ ad_revenue: -2.5, revenue_total_d0: "-1" })] }, OPTIONS);
    expect(row?.active_ad_rev).toBe("-2.5");
    expect(row?.cohort.d0?.iap_rev).toBe("-1");
  });

  it("metric cohort thiếu ⇒ null, không thành '0'", () => {
    const [row] = parseAdjustReport({ rows: [withoutKeys(baseRow(), "ad_revenue_total_d7")] }, OPTIONS);
    expect(row?.cohort.d7?.ad_rev).toBeNull();
    expect(row?.cohort.d7?.iap_rev).toBe("4.99");
  });

  it("không có creative_id_network ⇒ null", () => {
    const [absent, blank] = parseAdjustReport(
      { rows: [withoutKeys(baseRow(), "creative_id_network"), baseRow({ creative_id_network: "" })] },
      OPTIONS,
    );
    expect(absent?.creative_id_network).toBeNull();
    expect(blank?.creative_id_network).toBeNull();
  });

  it("thiếu dimension bắt buộc ⇒ ADJUST_RESPONSE_INVALID", () => {
    const error = failureOf(() =>
      parseAdjustReport({ rows: [withoutKeys(baseRow(), "campaign_id_network")] }, OPTIONS),
    );
    expect(error.reason).toBe("ADJUST_RESPONSE_INVALID");
    expect(error.code).toBe("UPSTREAM");
  });

  it("metric không phải số ⇒ ADJUST_RESPONSE_INVALID, không đoán", () => {
    for (const bad of ["abc", "1,000", "NaN", {}, true]) {
      const error = failureOf(() => parseAdjustReport({ rows: [baseRow({ installs: bad })] }, OPTIONS));
      expect(error.reason).toBe("ADJUST_RESPONSE_INVALID");
    }
  });

  it("body không có mảng rows ⇒ ADJUST_RESPONSE_INVALID", () => {
    for (const bad of [null, "x", {}, { rows: "no" }, { rows: [1] }]) {
      expect(failureOf(() => parseAdjustReport(bad, OPTIONS)).reason).toBe("ADJUST_RESPONSE_INVALID");
    }
  });

  it("rows rỗng ⇒ mảng rỗng", () => {
    expect(parseAdjustReport({ rows: [] }, OPTIONS)).toEqual([]);
  });
});

describe("parseAdjustSkan", () => {
  it("chuẩn hóa dòng SKAN, thiếu số ⇒ null", () => {
    const rows = parseAdjustSkan({
      rows: [
        { day: "2026-12-10", app_token: "abc", campaign_id_network: "7", skad_installs: "5", skad_total_installs: "0" },
        { day: "2026-12-10", app_token: "abc", campaign_id_network: "8" },
      ],
    });
    expect(rows).toEqual([
      { day: "2026-12-10", app_token: "abc", campaign_id_network: "7", skan_installs: "5", skan_total_installs: "0" },
      { day: "2026-12-10", app_token: "abc", campaign_id_network: "8", skan_installs: null, skan_total_installs: null },
    ]);
  });
});
