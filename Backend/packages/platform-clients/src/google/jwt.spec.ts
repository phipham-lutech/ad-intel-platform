import { createVerify } from "node:crypto";

import { GOOGLE_ADS_SCOPE } from "./config";
import { GooglePlatformError } from "./errors";
import { signGoogleJwt } from "./jwt";
import { TEST_CLIENT_EMAIL, TEST_PUBLIC_KEY, TEST_TOKEN_URI, serviceAccountKey } from "./test-support";

const ISSUED_AT = 1_800_000_000;

function decodeSegment(segment: string | undefined): unknown {
  return JSON.parse(Buffer.from(segment ?? "", "base64url").toString("utf8"));
}

describe("signGoogleJwt", () => {
  const jwt = signGoogleJwt(serviceAccountKey(), ISSUED_AT);
  const [header, claims, signature] = jwt.split(".");

  it("có đúng ba đoạn, header RS256", () => {
    expect(jwt.split(".")).toHaveLength(3);
    expect(decodeSegment(header)).toEqual({ alg: "RS256", typ: "JWT" });
  });

  it("claims có iss, scope Google Ads, aud là token_uri và sống đúng 1 giờ", () => {
    expect(decodeSegment(claims)).toEqual({
      iss: TEST_CLIENT_EMAIL,
      scope: GOOGLE_ADS_SCOPE,
      aud: TEST_TOKEN_URI,
      iat: ISSUED_AT,
      exp: ISSUED_AT + 3600,
    });
  });

  it("chữ ký RSA-SHA256 xác minh được bằng public key", () => {
    const verifier = createVerify("RSA-SHA256").update(`${String(header)}.${String(claims)}`);
    expect(verifier.verify(TEST_PUBLIC_KEY, Buffer.from(signature ?? "", "base64url"))).toBe(true);
  });

  it("khoá hỏng thì ném GOOGLE_KEY_INVALID mà không lộ mảnh khoá", () => {
    const broken = serviceAccountKey({ privateKey: "-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----" });
    try {
      signGoogleJwt(broken, ISSUED_AT);
      throw new Error("không ném lỗi");
    } catch (error) {
      expect(error).toBeInstanceOf(GooglePlatformError);
      expect((error as GooglePlatformError).reason).toBe("GOOGLE_KEY_INVALID");
      expect((error as GooglePlatformError).message).not.toContain("QUJD");
    }
  });
});
