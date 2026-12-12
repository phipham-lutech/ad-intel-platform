import { ValidationError } from "../errors";

import type { Money } from "./money";

// Số chữ số thập phân của minor unit theo ISO 4217. Chỉ liệt kê currency đã duyệt: currency vắng ở đây bị từ chối
// (`CURRENCY_NOT_SUPPORTED`), không đoán exponent.
//
// Phải là tập cha của danh sách tiền không phần lẻ ở Frontend (`lib/money.ts`: VND, JPY, KRW, CLP, ISK), nếu không
// hai đầu hiểu khác nhau cùng một currency.
export const CURRENCY_EXPONENT: Readonly<Record<string, number>> = {
  VND: 0,
  JPY: 0,
  KRW: 0,
  CLP: 0,
  ISK: 0,
  USD: 2,
  EUR: 2,
  GBP: 2,
  THB: 2,
  IDR: 2,
  PHP: 2,
  BRL: 2,
  INR: 2,
  MYR: 2,
  SGD: 2,
  AUD: 2,
  CAD: 2,
  NZD: 2,
  HKD: 2,
  TWD: 2,
  CNY: 2,
  MXN: 2,
  TRY: 2,
  PLN: 2,
  CZK: 2,
  SEK: 2,
  NOK: 2,
  DKK: 2,
  CHF: 2,
  ZAR: 2,
  AED: 2,
  SAR: 2,
};

// Google nhận tiền bằng micros: 1 đơn vị currency = 10^6 micros.
const MICROS_EXPONENT = 6;

export function exponentOf(currency: string): number | null {
  return Object.hasOwn(CURRENCY_EXPONENT, currency) ? (CURRENCY_EXPONENT[currency] ?? null) : null;
}

function exponentOrThrow(currency: string): number {
  const exponent = exponentOf(currency);
  if (exponent === null) {
    throw new ValidationError(`Currency ${currency} chưa được hỗ trợ.`, "CURRENCY_NOT_SUPPORTED");
  }
  return exponent;
}

function assertMinorUnits(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new RangeError(`amountMinor phải là số nguyên không âm an toàn, nhận: ${String(amountMinor)}`);
  }
}

// `amountMinor × 10^(6 − exponent)`. Kết quả luôn là bội của đơn vị nhỏ nhất của currency.
export function googleMicrosOf(amount: Money): number {
  const exponent = exponentOrThrow(amount.currency);
  assertMinorUnits(amount.amountMinor);
  const micros = amount.amountMinor * 10 ** (MICROS_EXPONENT - exponent);
  if (!Number.isSafeInteger(micros)) throw new RangeError(`Số tiền vượt giới hạn đổi sang micros: ${String(micros)}`);
  return micros;
}

// `amountMinor / 10^exponent` dạng chuỗi thập phân chính xác, cắt số 0 thừa ("50", "20.5"), không qua số thực.
export function tiktokBudgetOf(amount: Money): string {
  const exponent = exponentOrThrow(amount.currency);
  assertMinorUnits(amount.amountMinor);
  if (exponent === 0) return String(amount.amountMinor);
  const digits = String(amount.amountMinor).padStart(exponent + 1, "0");
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent).replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}
