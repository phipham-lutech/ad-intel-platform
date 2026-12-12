import { z } from "zod";

import { TiktokPlatformError } from "./errors";

import type { TiktokGrantResult } from "./types";

const grantSchema = z.object({
  access_token: z.string().min(1),
  scope: z.array(z.number().int()).default([]),
});

// Nhận `data` của `oauth2/access_token` (đã bóc khỏi body). `advertiser_ids` bị bỏ: danh sách advertiser đọc lại
// bằng lệnh riêng để đi qua cùng một đường ACL. Lỗi hình dạng không mang giá trị gốc vì `data` chứa token.
export function toGrantResult(data: unknown): TiktokGrantResult {
  const parsed = grantSchema.safeParse(data);
  if (!parsed.success) throw new TiktokPlatformError("TIKTOK_UNAVAILABLE");
  return { accessToken: parsed.data.access_token, scopes: parsed.data.scope };
}
