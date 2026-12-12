import { ValidationError } from "../errors";
import { CURRENCY_EXPONENT, exponentOf, googleMicrosOf, tiktokBudgetOf } from "./currency-exponent";

function reasonOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    if (error instanceof ValidationError) return error.reason;
  }
  return undefined;
}

describe("googleMicrosOf", () => {
  it("converts USD minor units to micros", () => {
    expect(googleMicrosOf({ amountMinor: 5000, currency: "USD" })).toBe(50_000_000);
  });

  it("converts VND without overflowing", () => {
    expect(googleMicrosOf({ amountMinor: 1_000_000, currency: "VND" })).toBe(1_000_000_000_000);
  });

  it("converts JPY", () => {
    expect(googleMicrosOf({ amountMinor: 500, currency: "JPY" })).toBe(500_000_000);
  });

  it("unknown currency => CURRENCY_NOT_SUPPORTED", () => {
    expect(reasonOf(() => googleMicrosOf({ amountMinor: 100, currency: "XAF" }))).toBe("CURRENCY_NOT_SUPPORTED");
  });

  it("rejects an amount that does not fit a safe integer", () => {
    expect(() => googleMicrosOf({ amountMinor: Number.MAX_SAFE_INTEGER, currency: "USD" })).toThrow(RangeError);
  });
});

describe("tiktokBudgetOf", () => {
  it.each([
    [5000, "USD", "50"],
    [2050, "USD", "20.5"],
    [5, "USD", "0.05"],
    [1_000_000, "VND", "1000000"],
  ])("%d %s => %s", (amountMinor, currency, expected) => {
    expect(tiktokBudgetOf({ amountMinor, currency })).toBe(expected);
  });

  it("unknown currency => CURRENCY_NOT_SUPPORTED", () => {
    expect(reasonOf(() => tiktokBudgetOf({ amountMinor: 100, currency: "XAF" }))).toBe("CURRENCY_NOT_SUPPORTED");
  });
});

describe("exponentOf", () => {
  it("returns null for a currency outside the table, including inherited object keys", () => {
    expect(exponentOf("XAF")).toBeNull();
    expect(exponentOf("constructor")).toBeNull();
  });

  it.each(["VND", "JPY", "KRW", "CLP", "ISK"])("%s has no minor units, as the Frontend declares", (currency) => {
    expect(exponentOf(currency)).toBe(0);
  });

  it.each(["USD", "EUR", "THB", "IDR", "PHP", "BRL", "INR"])("%s has two decimals", (currency) => {
    expect(exponentOf(currency)).toBe(2);
  });

  it("keeps every exponent within what Google micros can express", () => {
    expect(Object.values(CURRENCY_EXPONENT).every((exponent) => exponent >= 0 && exponent <= 6)).toBe(true);
  });
});
