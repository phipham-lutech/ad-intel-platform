import { decimalFromCount, decimalFromString, extractStatedNumbers, matchesWithinRounding, times100 } from "./numbers";

function dec(text: string) {
  const parsed = decimalFromString(text);
  if (parsed === null) throw new Error(`not a decimal: ${text}`);
  return parsed;
}

function readings(text: string): string[][] {
  return extractStatedNumbers(text).numbers.map((stated) =>
    stated.readings.map((reading) => `${reading.units.toString()}e-${String(reading.scale)}`),
  );
}

describe("decimal parsing", () => {
  it("keeps the exact digits of a pack decimal and drops the sign", () => {
    expect(decimalFromString("-0.0120")).toEqual({ units: 120n, scale: 4 });
    expect(decimalFromString("3120.4500")).toEqual({ units: 31204500n, scale: 4 });
    expect(decimalFromString("12")).toEqual({ units: 12n, scale: 0 });
  });

  it("rejects text that is not a plain decimal", () => {
    expect(decimalFromString("1e5")).toBeNull();
    expect(decimalFromString("")).toBeNull();
    expect(decimalFromString("1,5")).toBeNull();
  });

  it("turns a count into a decimal with scale 0", () => {
    expect(decimalFromCount(34)).toEqual({ units: 34n, scale: 0 });
  });
});

describe("rounding tolerance", () => {
  it("accepts the value rounded to the digits the text shows", () => {
    expect(matchesWithinRounding(dec("0.42"), dec("0.4210"))).toBe(true);
    expect(matchesWithinRounding(dec("0.421"), dec("0.4210"))).toBe(true);
    expect(matchesWithinRounding(dec("78.5"), dec("78.5"))).toBe(true);
    expect(matchesWithinRounding(dec("79"), dec("78.5"))).toBe(true);
    expect(matchesWithinRounding(dec("3120"), dec("3120.4500"))).toBe(true);
  });

  it("accepts the half step on either side and refuses anything further", () => {
    expect(matchesWithinRounding(dec("0.43"), dec("0.425"))).toBe(true);
    expect(matchesWithinRounding(dec("0.42"), dec("0.425"))).toBe(true);
    expect(matchesWithinRounding(dec("0.44"), dec("0.425"))).toBe(false);
    expect(matchesWithinRounding(dec("0.41"), dec("0.4210"))).toBe(false);
    expect(matchesWithinRounding(dec("3121"), dec("3120.4500"))).toBe(false);
  });

  it("multiplies by one hundred without losing digits", () => {
    expect(times100(dec("0.4210"))).toEqual({ units: 421000n, scale: 4 });
    expect(matchesWithinRounding(dec("42"), times100(dec("0.4210")))).toBe(true);
  });
});

describe("numbers in Vietnamese text", () => {
  it("reads a decimal comma and a decimal point", () => {
    expect(readings("ROAS đạt 0,42")).toEqual([["42e-2"]]);
    expect(readings("ROAS đạt 0.4210")).toEqual([["4210e-4"]]);
  });

  it("reads both separators with the last one as the decimal mark", () => {
    expect(readings("chi 3.120,45 USD")).toEqual([["312045e-2"]]);
    expect(readings("chi 3,120.45 USD")).toEqual([["312045e-2"]]);
  });

  it("offers a decimal and a thousands reading when one separator is followed by three digits", () => {
    expect(readings("chi 3.120 USD")).toEqual([["3120e-3", "3120e-0"]]);
    expect(readings("có 1.234.567 lượt hiển thị")).toEqual([["1234567e-0"]]);
  });

  it("marks a number followed by a percent sign", () => {
    const [stated] = extractStatedNumbers("cao hơn 78,5 % Peer Group").numbers;
    expect(stated?.percent).toBe(true);
    expect(extractStatedNumbers("cao hơn 78,5 Peer Group").numbers[0]?.percent).toBe(false);
  });

  it("collects evidence ids, gate codes and cohort ages instead of reading them as numbers", () => {
    const parsed = extractStatedNumbers("Theo E2 và E10, ROAS D7 qua Gate G3 nhưng trượt G4 ở d30.");
    expect(parsed.numbers).toEqual([]);
    expect(parsed.evidenceMentions).toEqual(["E2", "E10"]);
    expect(parsed.cohortDays).toEqual([7, 30]);
  });

  it("collects date parts for the caller to check", () => {
    const parsed = extractStatedNumbers("từ 29/11 đến 2026-12-12");
    expect(parsed.numbers).toEqual([]);
    expect(parsed.dateParts).toEqual([29, 11, 2026, 12, 12]);
  });

  it("still sees a number glued to a unit and a number after a range dash", () => {
    expect(readings("tăng 12k")).toHaveLength(1);
    expect(readings("từ 3 - 5 ngày")).toHaveLength(2);
  });

  it("ignores digits inside words made of letters and digits that are not a known code", () => {
    expect(extractStatedNumbers("model gpt4 chạy").numbers).toEqual([]);
  });
});
