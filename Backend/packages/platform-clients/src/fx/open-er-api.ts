import { z } from "zod";

import { decimalOf, divideDecimal } from "./decimal";
import { FxSourceError } from "./errors";
import { getJson } from "./http";

import type { FetchLike } from "../http";
import type { FxQuote } from "./types";

export const OPEN_ER_API_URL = "https://open.er-api.com/v6/latest/USD";
export const OPEN_ER_API_TIMEOUT_MS = 15_000;

const bodySchema = z.object({
  result: z.literal("success"),
  base_code: z.literal("USD"),
  rates: z.record(z.string(), z.unknown()),
  time_last_update_utc: z.string().optional(),
});

export interface OpenErApiClientOptions {
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
  readonly url?: string;
}

// Nguồn dự phòng của FX Rate (FR-ING-05): tỷ giá trung bình của open.er-api.com, cơ sở USD. `rates[X]` là số X đổi
// được từ 1 USD: units_per_usd = rates[X] nguyên văn, X→USD = 1 / rates[X].
export class OpenErApiClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly url: string;

  constructor(options: OpenErApiClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? OPEN_ER_API_TIMEOUT_MS;
    this.url = options.url ?? OPEN_ER_API_URL;
  }

  async fetchRateToUsd(currency: string): Promise<FxQuote> {
    const parsed = bodySchema.safeParse(await getJson(this.fetchImpl, this.url, this.timeoutMs));
    if (!parsed.success) throw new FxSourceError("FX_SOURCE_INVALID", "phản hồi sai hình");
    const raw = parsed.data.rates[currency];
    if (raw === undefined) throw new FxSourceError("FX_CURRENCY_NOT_LISTED");
    const perUsd = decimalOf(raw);
    if (perUsd === null) throw new FxSourceError("FX_SOURCE_INVALID", `tỷ giá ${currency} không đọc được`);
    return {
      source: "open_er_api",
      basis: "mid",
      currency,
      units_per_usd: perUsd,
      rate_to_usd: divideDecimal("1", perUsd),
      as_of: parsed.data.time_last_update_utc ?? null,
    };
  }
}
