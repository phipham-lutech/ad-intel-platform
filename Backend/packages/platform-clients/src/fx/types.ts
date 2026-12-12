export type FxSourceName = "vietcombank" | "open_er_api";

export type FxBasis = "sell" | "mid";

// Tỷ giá, luôn là chuỗi thập phân:
// - `units_per_usd`: số đơn vị `currency` cho 1 USD — đúng chiều `fx_rate_applied` của spec §7.1
//   (`spend_usd = spend_original / fx_rate_applied`), giữ nguyên văn số nguồn niêm yết khi có thể (VND của
//   Vietcombank = giá bán USD, open.er-api = rates[X]). Đây là giá trị nên lưu vào fx_daily_rates.
// - `rate_to_usd`: chiều ngược lại (USD cho 1 đơn vị), làm tròn ở `DIVISION_SCALE` chữ số; chỉ để tham khảo.
export interface FxQuote {
  readonly source: FxSourceName;
  readonly basis: FxBasis;
  readonly currency: string;
  readonly units_per_usd: string;
  readonly rate_to_usd: string;
  readonly as_of: string | null;
}
