import { base32Decode, base32Encode, generateTotpSecret, otpauthUrl, totpCode, verifyTotp } from "./totp";

const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("totp", () => {
  it("matches the RFC 6238 SHA-1 test vectors truncated to 6 digits", () => {
    const vectors: [number, string][] = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
    ];
    for (const [seconds, expected] of vectors) {
      expect(totpCode(RFC_SECRET, seconds * 1000)).toBe(expected);
    }
  });

  it("round-trips base32 and rejects invalid input", () => {
    expect(base32Encode(RFC_SECRET)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")?.equals(RFC_SECRET)).toBe(true);
    expect(base32Decode("gezd gnbv")?.length).toBe(5);
    expect(base32Decode("not*base32")).toBeNull();
  });

  it("generates 160-bit secrets", () => {
    const first = generateTotpSecret();
    expect(first.length).toBe(20);
    expect(generateTotpSecret().equals(first)).toBe(false);
  });

  it("accepts the current and adjacent steps and reports the matched step", () => {
    const now = 1_700_000_010_000;
    const step = Math.floor(now / 30_000);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now), now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 30_000), now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now + 30_000), now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 60_000), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12345", now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", now)).toBeNull();
  });

  it("builds an otpauth url with an encoded label and issuer", () => {
    const url = otpauthUrl("a+b@lutech.vn", RFC_SECRET);
    expect(url).toBe(
      "otpauth://totp/Ads%20Analytics:a%2Bb%40lutech.vn?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Ads%20Analytics&algorithm=SHA1&digits=6&period=30",
    );
  });
});
