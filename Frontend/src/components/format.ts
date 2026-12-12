export type NumericInput = string | number;

const toNumber = (value: NumericInput): number => (typeof value === "number" ? value : Number(value.trim()));

export const isPendingValue = (value: unknown): value is null | undefined | "" => {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") return !Number.isFinite(value);
  if (typeof value === "string") return value.trim() === "" || !Number.isFinite(Number(value));
  return true;
};

const numberFormat = (fractionDigits: number): Intl.NumberFormat =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits });

export const formatInteger = (value: NumericInput): string => numberFormat(0).format(toNumber(value));

export const formatUsd = (value: NumericInput, fractionDigits = 0): string =>
  `$${numberFormat(fractionDigits).format(toNumber(value))}`;

export const formatPercent = (ratio: NumericInput, fractionDigits = 1): string =>
  `${numberFormat(fractionDigits).format(toNumber(ratio) * 100)}%`;

export const formatClock = (iso: string): string | null => {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
};
