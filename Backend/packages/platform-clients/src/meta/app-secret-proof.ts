import { createHmac } from "node:crypto";

// Bằng chứng chống đánh cắp token: HMAC-SHA256(access_token, app_secret), hex.
export function appSecretProof(token: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(token).digest("hex");
}
