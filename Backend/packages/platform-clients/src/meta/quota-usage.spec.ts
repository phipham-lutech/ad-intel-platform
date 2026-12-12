import { parseBucUsage } from "./buc-throttle";
import { quotaScopeOf } from "./graph-error";
import { isBlockedNow, type QuotaSnapshot } from "./quota";
import { parseAppUsage, parseBucAccounts } from "./quota-usage";

describe("parseAppUsage", () => {
  it("lấy số lớn nhất trong call_count, total_cputime, total_time", () => {
    expect(parseAppUsage('{"call_count":12,"total_cputime":3,"total_time":40}')).toBe(40);
  });

  it("thiếu chỉ số nào thì bỏ qua chỉ số đó", () => {
    expect(parseAppUsage('{"call_count":7}')).toBe(7);
  });

  it("header thiếu hoặc hỏng ⇒ null, không ném", () => {
    for (const header of [null, "", "x", "[]"]) {
      expect(parseAppUsage(header)).toBeNull();
    }
  });
});

describe("parseBucAccounts", () => {
  const header = JSON.stringify({
    "1234": [
      { type: "ads_management", call_count: 5, total_time: 96, estimated_time_to_regain_access: 23 },
      { type: "ads_insights", call_count: 2, estimated_time_to_regain_access: 0 },
    ],
  });

  it("mỗi account một dòng: % lớn nhất và số phút mở lại lớn nhất", () => {
    expect(parseBucAccounts(header)).toEqual([{ accountExternalId: "1234", usagePercent: 96, regainMinutes: 23 }]);
  });

  it("bỏ tiền tố act_ khỏi khoá header", () => {
    const withPrefix = JSON.stringify({ act_987: [{ call_count: 10 }] });
    expect(parseBucAccounts(withPrefix)).toEqual([{ accountExternalId: "987", usagePercent: 10, regainMinutes: null }]);
  });

  it("estimated_time_to_regain_access bằng 0 hoặc thiếu ⇒ regainMinutes null", () => {
    const zero = JSON.stringify({ "55": [{ call_count: 1, estimated_time_to_regain_access: 0 }] });
    expect(parseBucAccounts(zero)).toEqual([{ accountExternalId: "55", usagePercent: 1, regainMinutes: null }]);
  });

  const oddRegain = JSON.stringify({
    "77": [
      { type: "ads_management", call_count: 81, estimated_time_to_regain_access: null },
      { type: "ads_insights", total_time: 12, estimated_time_to_regain_access: "23" },
    ],
  });

  it("giờ mở lại là null hoặc chuỗi ⇒ regainMinutes null, % vẫn giữ", () => {
    expect(parseBucAccounts(oddRegain)).toEqual([{ accountExternalId: "77", usagePercent: 81, regainMinutes: null }]);
  });

  it("parseBucUsage không về 0 khi giờ mở lại có giá trị lạ", () => {
    expect(parseBucUsage(oddRegain)).toBe(81);
  });

  it("header thiếu hoặc hỏng ⇒ mảng rỗng", () => {
    for (const bad of [null, "", "x", "[]", '{"1":"nope"}']) {
      expect(parseBucAccounts(bad)).toEqual([]);
    }
  });
});

describe("isBlockedNow", () => {
  const now = new Date("2026-10-23T10:00:00.000Z");
  const base: QuotaSnapshot = {
    usagePercent: 50,
    blocked: false,
    regainAt: null,
    regainAtIsEstimate: false,
    measuredAt: new Date("2026-10-23T09:59:00.000Z"),
  };

  it("blocked và giờ mở lại còn ở tương lai ⇒ đang chặn", () => {
    expect(isBlockedNow({ ...base, blocked: true, regainAt: new Date("2026-10-23T10:05:00.000Z") }, now)).toBe(true);
  });

  it("blocked nhưng giờ mở lại đã qua ⇒ hết chặn", () => {
    expect(isBlockedNow({ ...base, blocked: true, regainAt: new Date("2026-10-23T09:55:00.000Z") }, now)).toBe(false);
  });

  it("blocked, đã qua giờ mở lại mà số % còn 100 ⇒ hết chặn", () => {
    const snapshot = { ...base, blocked: true, usagePercent: 100, regainAt: new Date("2026-10-23T09:55:00.000Z") };
    expect(isBlockedNow(snapshot, now)).toBe(false);
  });

  it("blocked mà không biết giờ mở lại ⇒ vẫn chặn", () => {
    expect(isBlockedNow({ ...base, blocked: true, regainAt: null }, now)).toBe(true);
  });

  it("chưa bị từ chối nhưng đã dùng 100% ⇒ coi như chặn", () => {
    expect(isBlockedNow({ ...base, usagePercent: 100, blocked: false }, now)).toBe(true);
  });

  const MINUTE = 60_000;
  const at = (minutesAfterMeasured: number): Date =>
    new Date(base.measuredAt.getTime() + minutesAfterMeasured * MINUTE);

  it("blocked không có giờ mở lại, còn trong một cửa sổ ước lượng ⇒ chặn", () => {
    expect(isBlockedNow({ ...base, blocked: true, regainAt: null }, at(59))).toBe(true);
  });

  it("blocked không có giờ mở lại, đã quá một cửa sổ ước lượng ⇒ hết chặn", () => {
    expect(isBlockedNow({ ...base, blocked: true, regainAt: null }, at(61))).toBe(false);
  });

  it("dùng 100% chưa bị từ chối, còn trong một cửa sổ ước lượng ⇒ chặn", () => {
    expect(isBlockedNow({ ...base, usagePercent: 100, blocked: false }, at(59))).toBe(true);
  });

  it("dùng 100% chưa bị từ chối, đã quá một cửa sổ ước lượng ⇒ hết chặn", () => {
    expect(isBlockedNow({ ...base, usagePercent: 100, blocked: false }, at(61))).toBe(false);
  });

  it("BUC dùng 100% chưa bị từ chối, Meta báo 23 phút ⇒ chặn tới giờ Meta báo, không tới hết cửa sổ ước lượng", () => {
    const snapshot = { ...base, usagePercent: 100, blocked: false, regainAt: at(23) };
    expect(isBlockedNow(snapshot, at(22))).toBe(true);
    expect(isBlockedNow(snapshot, at(24))).toBe(false);
  });

  it("chưa có ảnh chụp ⇒ không chặn", () => {
    expect(isBlockedNow(null, now)).toBe(false);
  });

  it("dùng dưới 100% và không bị từ chối ⇒ không chặn", () => {
    expect(isBlockedNow(base, now)).toBe(false);
  });
});

describe("quotaScopeOf — mã 32", () => {
  // Khoá quyết định D16 của kế hoạch hàng đợi đăng (docs/archive/2-meta-ket-noi.md):
  // mã 32 giữ là APP. Hẹp nhầm thành ACCOUNT thì account khác gọi tiếp và đốt quota cả app; rộng nhầm thì chỉ chờ
  // thêm — mà chưa có số đo nào cho biết mã 32 thuộc phạm vi nào. Đổi phạm vi mã này phải có số đo, không đoán.
  it("code 32 stays APP (D16)", () => {
    expect(quotaScopeOf(32)).toBe("APP");
  });
});
