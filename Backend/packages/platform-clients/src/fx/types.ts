export type FxSourceName = "vietcombank" | "open_er_api";

export type FxBasis = "sell" | "mid";

// Tỷ giá quy về USD: `rate_to_usd` là số USD đổi được từ 1 đơn vị `currency`, luôn là chuỗi thập phân.
export interface FxQuote {
  readonly source: FxSourceName;
  readonly basis: FxBasis;
  readonly currency: string;
  readonly rate_to_usd: string;
  readonly as_of: string | null;
}
