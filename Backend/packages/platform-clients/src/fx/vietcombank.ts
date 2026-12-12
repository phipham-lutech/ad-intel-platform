import { z } from "zod";

import { decimalOf, divideDecimal } from "./decimal";
import { FxSourceError } from "./errors";
import { getJson } from "./http";

import type { FetchLike } from "../http";
import type { FxQuote } from "./types";

export const VIETCOMBANK_RATES_URL = "https://www.vietcombank.com.vn/api/exchangerates";
export const VIETCOMBANK_TIMEOUT_MS = 15_000;

// Khoảng VND/USD chấp nhận được. Ngoài khoảng này gần như chắc chắn là cột sai hoặc đơn vị sai (vd bảng giá theo
// nghìn đồng), nên từ chối thay vì trả tỷ giá lệch hàng nghìn lần.
const USD_SELL_MIN = 5_000;
const USD_SELL_MAX = 200_000;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const bodySchema = z.object({
  Data: z.array(z.object({ currencyCode: z.unknown(), sell: z.unknown().optional() })).min(1),
  Date: z.string().optional(),
  UpdatedDate: z.string().optional(),
});

export interface VietcombankClientOptions {
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
  readonly baseUrl?: string;
}

function invalid(note: string): FxSourceError {
  return new FxSourceError("FX_SOURCE_INVALID", note);
}

// Vietcombank niêm yết "-" cho loại tiền không bán; bất kỳ giá trị nào khác không đọc được là dữ liệu hỏng.
function sellOf(raw: unknown, currency: string): string | null {
  if (typeof raw === "string" && raw.trim() === "-") return null;
  const value = decimalOf(raw);
  if (value === null) throw invalid(`giá bán ${currency} không đọc được`);
  return value;
}

// Bảng tỷ giá BÁN: VND cho 1 đơn vị mỗi loại tiền, loại không niêm yết bị bỏ. Lỗi định dạng ⇒ FX_SOURCE_INVALID.
export function parseVietcombankSellRates(body: unknown): {
  sell: Map<string, string>;
  asOf: string | null;
  tableDay: string | null;
} {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) throw invalid("thiếu bảng Data");
  const sell = new Map<string, string>();
  for (const row of parsed.data.Data) {
    if (typeof row.currencyCode !== "string" || !/^[A-Z]{3}$/.test(row.currencyCode)) throw invalid("mã tiền lạ");
    const value = sellOf(row.sell, row.currencyCode);
    if (value !== null) sell.set(row.currencyCode, value);
  }
  const usd = sell.get("USD");
  if (usd === undefined) throw invalid("thiếu giá bán USD");
  if (Number(usd) < USD_SELL_MIN || Number(usd) > USD_SELL_MAX) throw invalid("giá bán USD ngoài khoảng hợp lý");
  const tableDay = parsed.data.Date?.slice(0, 10) ?? null;
  if (tableDay !== null && !ISO_DAY.test(tableDay)) throw invalid("ngày của bảng sai dạng");
  return { sell, asOf: parsed.data.UpdatedDate ?? null, tableDay };
}

// Nguồn chính của FX Rate (FR-ING-05): tỷ giá BÁN của Vietcombank, quy về USD qua VND: 1 USD = bán(USD) VND =
// bán(USD) / bán(X) đơn vị X. VND giữ nguyên văn giá bán USD (vd "26170.00"). Nếu bảng ghi `Date` khác ngày yêu cầu
// (nguồn bỏ qua `?date=`) thì từ chối thay vì lặng lẽ dùng tỷ giá ngày khác.
export class VietcombankClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(options: VietcombankClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? VIETCOMBANK_TIMEOUT_MS;
    this.baseUrl = options.baseUrl ?? VIETCOMBANK_RATES_URL;
  }

  async fetchRateToUsd(currency: string, day: string): Promise<FxQuote> {
    if (!ISO_DAY.test(day)) throw new RangeError("Ngày phải có dạng YYYY-MM-DD.");
    const body = await getJson(this.fetchImpl, `${this.baseUrl}?date=${day}`, this.timeoutMs);
    const { sell, asOf, tableDay } = parseVietcombankSellRates(body);
    if (tableDay !== null && tableDay !== day) throw invalid(`bảng của ngày ${tableDay}, không phải ${day}`);
    const usd = sell.get("USD");
    const own = currency === "VND" ? "1" : sell.get(currency);
    if (usd === undefined || own === undefined) throw new FxSourceError("FX_CURRENCY_NOT_LISTED");
    const unitsPerUsd = currency === "USD" ? "1" : currency === "VND" ? usd : divideDecimal(usd, own);
    return {
      source: "vietcombank",
      basis: "sell",
      currency,
      units_per_usd: unitsPerUsd,
      rate_to_usd: currency === "USD" ? "1" : divideDecimal(own, usd),
      as_of: asOf,
    };
  }
}
