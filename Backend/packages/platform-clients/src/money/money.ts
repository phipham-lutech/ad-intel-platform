// Mã tiền tệ ISO 4217, ví dụ "VND", "USD".
export type CurrencyCode = string;

// Tiền luôn là số nguyên minor units kèm currency — không bao giờ là số trần.
export interface Money {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export function money(amountMinor: number, currency: CurrencyCode): Money {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`Money.amountMinor phải là số nguyên an toàn, nhận: ${String(amountMinor)}`);
  }
  return { amountMinor, currency };
}

// Meta báo "không giới hạn" bằng **sentinel** ≈ 2^63/10^4, không phải `null`
// (thường gặp ở `spend_cap` khi người dùng đặt giới hạn rồi bỏ).
//
// Ngưỡng chứ không so bằng: Meta từng trả nhiều biến thể độ dài tuỳ endpoint/version
// (`922337203685477`, `92233720368547758`…). Một giá trị lớn cỡ này không thể là số tiền
// thật — 9.2 tỷ đơn vị tiền — nên chặn cả dải an toàn hơn khớp từng hằng số.
const META_UNLIMITED_MINOR = 922_337_203_685_477;

// Meta trả tiền dưới dạng chuỗi số **đã ở minor units** ("Expressed as integer value of the
// subunit in your currency"). Không nhân/chia thêm — chỉ ép kiểu và chặn giá trị rác.
//
// `undefined` = **không có giới hạn/giá trị**. Domain coi "chưa đặt" là mặc định; muốn có giới hạn
// thì phải có giá trị thật. Nhờ vậy sentinel của Meta không lọt vào `Money` thành một con số
// khổng lồ mà automation (Phase 4) có thể hiểu là "còn rất nhiều room".
//
// Lưu ý: `Number.isSafeInteger` **không** chặn được sentinel — nó nhỏ hơn `MAX_SAFE_INTEGER`
// (9_007_199_254_740_991) khoảng 9.7 lần nên đi qua guard trót lọt.
export function minorFromMeta(raw: string | number | null | undefined, currency: CurrencyCode): Money | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isSafeInteger(parsed)) return undefined;
  if (parsed >= META_UNLIMITED_MINOR) return undefined;
  return { amountMinor: parsed, currency };
}
