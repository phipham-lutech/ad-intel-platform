import type { Schemas } from "../../../api/client";

// Mirrors counted_revenue_shares in Postgres (migration rev_001, ADR 0012): the preview must agree with the analytics.
const DEFAULT_FEE = 0.3;
const DEFAULT_ANDROID_SUB_FEE = 0.15;
const PERCENT = /^\d{1,2}(\.\d{1,2})?$/;

export type NotCounted = "noMonetization" | "noStream" | "unverified";
export type StreamShare = { counted: true; share: number } | { counted: false; reason: NotCounted };

export interface ShareInput {
  monetization: Schemas["Monetization"] | null;
  os: Schemas["Os"];
  priceBasis: Schemas["PriceBasis"];
  taxRate: number;
  refundRate: number;
  iapVerified: boolean;
  fees: readonly Schemas["StoreFee"][];
}

const trimZeros = (fixed: string): string => (fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed);

export const toPercent = (rate: string): string => trimZeros((Number(rate) * 100).toFixed(2));

export const fromPercent = (percent: string): string | null => {
  const value = percent.trim().replace(",", ".");
  return PERCENT.test(value) ? trimZeros((Number(value) / 100).toFixed(4)) : null;
};

export const feeOn = (
  fees: readonly Schemas["StoreFee"][],
  stream: Schemas["RevenueStream"],
  os: Schemas["Os"],
  day: string,
): number => {
  const latest = fees
    .filter((fee) => fee.stream === stream && fee.effective_from <= day)
    .reduce<Schemas["StoreFee"] | null>(
      (best, fee) => (best === null || fee.effective_from > best.effective_from ? fee : best),
      null,
    );
  if (latest !== null) return Number(latest.rate);
  return stream === "sub" && os === "android" ? DEFAULT_ANDROID_SUB_FEE : DEFAULT_FEE;
};

const notCounted = (input: ShareInput, stream: Schemas["RevenueStream"]): NotCounted | null => {
  if (input.monetization === null) return "noMonetization";
  if (input.monetization !== "hybrid" && input.monetization !== stream) return "noStream";
  return stream === "iap" && !input.iapVerified ? "unverified" : null;
};

export const streamShare = (input: ShareInput, stream: Schemas["RevenueStream"], day: string): StreamShare => {
  const reason = notCounted(input, stream);
  if (reason !== null) return { counted: false, reason };
  const fee = input.priceBasis === "net" ? 0 : feeOn(input.fees, stream, input.os, day);
  const tax = input.priceBasis === "gross_incl_tax" ? input.taxRate : 0;
  return { counted: true, share: ((1 - input.refundRate) * (1 - fee)) / (1 + tax) };
};
