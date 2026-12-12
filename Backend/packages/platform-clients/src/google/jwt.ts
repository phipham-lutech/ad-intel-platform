import { createSign } from "node:crypto";

import { GOOGLE_ADS_SCOPE, GOOGLE_JWT_LIFETIME_SECONDS } from "./config";
import { GooglePlatformError, type ServiceAccountKey } from "./errors";

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

// JWT RS256 để đổi lấy access token (luồng service account của Google). Ký bằng `node:crypto`, không thư viện.
export function signGoogleJwt(key: ServiceAccountKey, issuedAtSeconds: number): string {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: key.clientEmail,
      scope: GOOGLE_ADS_SCOPE,
      aud: key.tokenUri,
      iat: issuedAtSeconds,
      exp: issuedAtSeconds + GOOGLE_JWT_LIFETIME_SECONDS,
    }),
  );
  const unsigned = `${header}.${claims}`;
  try {
    return `${unsigned}.${base64Url(createSign("RSA-SHA256").update(unsigned).sign(key.privateKey))}`;
  } catch {
    // Lỗi của OpenSSL có thể trích mảnh khoá; bỏ hẳn, chỉ báo "khoá sai dạng".
    throw new GooglePlatformError("GOOGLE_KEY_INVALID");
  }
}
