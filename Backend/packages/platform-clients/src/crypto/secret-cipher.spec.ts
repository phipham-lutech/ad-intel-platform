import { randomBytes } from "node:crypto";

import { SecretCipher, SecretUnreadableError } from "./secret-cipher";
import { DomainError } from "../errors";

const KEY = randomBytes(32).toString("base64");
const OTHER_KEY = randomBytes(32).toString("base64");

describe("SecretCipher", () => {
  it("mã hoá rồi giải mã trả đúng chuỗi gốc, kể cả chuỗi nhiều dòng và ký tự Unicode", () => {
    const cipher = new SecretCipher(KEY);
    const plain = '{"private_key":"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----","tên":"quảng cáo"}';

    expect(cipher.decrypt(cipher.encrypt(plain))).toBe(plain);
  });

  it("chuỗi rỗng cũng khứ hồi được", () => {
    const cipher = new SecretCipher(KEY);

    expect(cipher.decrypt(cipher.encrypt(""))).toBe("");
  });

  it("dạng lưu là v1:<iv>:<tag>:<ct>, IV 12 byte, tag 16 byte, và không chứa bản rõ", () => {
    const stored = new SecretCipher(KEY).encrypt("bí-mật-rất-dài");
    const [version, iv, tag, ciphertext] = stored.split(":");

    expect(version).toBe("v1");
    expect(Buffer.from(iv ?? "", "base64")).toHaveLength(12);
    expect(Buffer.from(tag ?? "", "base64")).toHaveLength(16);
    expect(ciphertext).toBeTruthy();
    expect(stored).not.toContain("bí-mật-rất-dài");
  });

  it("hai lần mã hoá cùng bản rõ cho hai kết quả khác nhau (IV ngẫu nhiên)", () => {
    const cipher = new SecretCipher(KEY);

    expect(cipher.encrypt("giống nhau")).not.toBe(cipher.encrypt("giống nhau"));
  });

  it("khoá khác giải không ra: ném SecretUnreadableError", () => {
    const stored = new SecretCipher(KEY).encrypt("bí mật");

    expect(() => new SecretCipher(OTHER_KEY).decrypt(stored)).toThrow(SecretUnreadableError);
  });

  it("dữ liệu bị sửa một byte: ném SecretUnreadableError", () => {
    const cipher = new SecretCipher(KEY);
    const [version, iv, tag, ciphertext] = cipher.encrypt("bí mật dài hơn một khối").split(":");
    const bytes = Buffer.from(ciphertext ?? "", "base64");
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    const tampered = [version, iv, tag, bytes.toString("base64")].join(":");

    expect(() => cipher.decrypt(tampered)).toThrow(SecretUnreadableError);
  });

  it("tag bị sửa: ném SecretUnreadableError", () => {
    const cipher = new SecretCipher(KEY);
    const [version, iv, , ciphertext] = cipher.encrypt("bí mật").split(":");
    const tampered = [version, iv, randomBytes(16).toString("base64"), ciphertext].join(":");

    expect(() => cipher.decrypt(tampered)).toThrow(SecretUnreadableError);
  });

  it.each([
    ["chuỗi rỗng", ""],
    ["không có dấu hai chấm", "khongphaidinhdang"],
    ["thiếu một phần", "v1:aaaa:bbbb"],
    ["thừa một phần", "v1:aaaa:bbbb:cccc:dddd"],
    ["sai phiên bản", "v2:aaaa:bbbb:cccc"],
    ["iv sai độ dài", "v1:aaaa:bbbb:cccc"],
  ])("sai định dạng (%s): ném SecretUnreadableError, không phải Error trần", (_label, stored) => {
    expect(() => new SecretCipher(KEY).decrypt(stored)).toThrow(SecretUnreadableError);
  });

  it("SecretUnreadableError là lỗi miền, mã SECRET_UNREADABLE, thông điệp không lộ khoá hay dữ liệu", () => {
    const stored = new SecretCipher(KEY).encrypt("bí mật");
    let caught: unknown;
    try {
      new SecretCipher(OTHER_KEY).decrypt(stored);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(DomainError);
    expect(caught).toMatchObject({ code: "SECRET_UNREADABLE", name: "SecretUnreadableError" });
    const message = (caught as Error).message;
    expect(message).not.toContain(KEY);
    expect(message).not.toContain(OTHER_KEY);
    expect(message).not.toContain(stored);
  });

  describe("khoá đầu vào", () => {
    it("khoá không phải base64 của đúng 32 byte bị từ chối ngay lúc dựng", () => {
      expect(() => new SecretCipher(randomBytes(16).toString("base64"))).toThrow(/32 byte/);
      expect(() => new SecretCipher(randomBytes(48).toString("base64"))).toThrow(/32 byte/);
      expect(() => new SecretCipher("")).toThrow(/32 byte/);
    });

    it("thông điệp lỗi khoá không chứa giá trị khoá", () => {
      const shortKey = randomBytes(16).toString("base64");
      let message = "";
      try {
        new SecretCipher(shortKey);
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).not.toBe("");
      expect(message).not.toContain(shortKey);
    });
  });
});
