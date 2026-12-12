import { decimalOf, divideDecimal } from "./decimal";

describe("decimalOf", () => {
  it("nhận chuỗi số kể cả có dấu phẩy ngăn nghìn", () => {
    expect(decimalOf("26,170.00")).toBe("26170.00");
    expect(decimalOf(" 25390 ")).toBe("25390");
    expect(decimalOf("0.5")).toBe("0.5");
  });

  it("số JSON thành chuỗi thập phân, kể cả dạng mũ", () => {
    expect(decimalOf(25000.5)).toBe("25000.5");
    expect(decimalOf(1e-7)).toBe("0.0000001");
    expect(decimalOf(2e21)).toBe("2000000000000000000000");
  });

  it("giá trị không phải số dương ⇒ null", () => {
    for (const bad of ["", "-", "abc", "1.2.3", "1,2,3x", "NaN", "-5", "0", "0.00", null, undefined, {}, [], true]) {
      expect(decimalOf(bad)).toBeNull();
    }
    expect(decimalOf(Number.NaN)).toBeNull();
    expect(decimalOf(Number.POSITIVE_INFINITY)).toBeNull();
    expect(decimalOf(-1)).toBeNull();
    expect(decimalOf(0)).toBeNull();
  });
});

describe("divideDecimal", () => {
  it("chia chính xác bằng số học thập phân, bỏ số 0 thừa ở đuôi", () => {
    expect(divideDecimal("1", "4")).toBe("0.25");
    expect(divideDecimal("26170.00", "26170")).toBe("1");
    expect(divideDecimal("16600", "26170.00")).toBe("0.634314100114635078");
  });

  it("1 / 25390 giữ đủ chữ số có nghĩa", () => {
    expect(divideDecimal("1", "25390")).toBe("0.000039385584875935");
  });

  it("làm tròn nửa lên ở chữ số cuối", () => {
    expect(divideDecimal("2", "3")).toBe("0.666666666666666667");
  });

  it("chia cho 0 ⇒ RangeError", () => {
    expect(() => divideDecimal("1", "0")).toThrow(RangeError);
  });
});
