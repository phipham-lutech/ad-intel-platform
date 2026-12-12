import { z } from "zod";

import type { QuotaObservation } from "./quota";

// Đọc hai header quota của Graph API. Header thiếu hoặc hỏng ⇒ `null` / `[]`, KHÔNG ném:
// Meta không luôn gửi các header này, và một header lạ không được làm hỏng request đã thành công.

const metricsSchema = z.object({
  call_count: z.number().optional(),
  total_cputime: z.number().optional(),
  total_time: z.number().optional(),
});

// `x-app-usage`: một object % đã dùng của quota cả app.
const appHeaderSchema = metricsSchema;

// `x-business-use-case-usage`: map account → mảng entry, mỗi entry một loại use case (ads_management…).
// Giờ mở lại có giá trị lạ (`null`, chuỗi) thì chỉ thành "không biết" (`.catch`): để nó làm hỏng cả header là
// mất luôn số % — `parseBucUsage` về 0 và cảnh báo sắp hết quota im lặng đúng lúc cần nó nhất.
const bucHeaderSchema = z.record(
  z.string(),
  z.array(metricsSchema.extend({ estimated_time_to_regain_access: z.number().optional().catch(undefined) })),
);

const ACCOUNT_PREFIX = "act_";

function decodeJson(header: string | null): unknown {
  if (header === null || header === "") return undefined;
  try {
    return JSON.parse(header);
  } catch {
    return undefined;
  }
}

// `null` khi entry không có chỉ số nào — không đo được thì không được báo là 0%.
function maxMetric(entry: z.infer<typeof metricsSchema>): number | null {
  let max: number | null = null;
  for (const metric of [entry.call_count, entry.total_cputime, entry.total_time]) {
    if (metric !== undefined && (max === null || metric > max)) max = metric;
  }
  return max;
}

// % lớn nhất trong `x-app-usage`; `null` khi header thiếu, hỏng hoặc không có chỉ số nào.
export function parseAppUsage(header: string | null): number | null {
  const parsed = appHeaderSchema.safeParse(decodeJson(header));
  if (!parsed.success) return null;
  return maxMetric(parsed.data);
}

// Mỗi account trong `x-business-use-case-usage` một dòng: % lớn nhất qua mọi use case, và số phút mở lại lớn nhất.
// Khoá header có thể kèm `act_` — bỏ đi để `accountExternalId` cùng dạng với id lưu trong DB.
// `estimated_time_to_regain_access` bằng 0 nghĩa là không bị chặn, nên quy về `null` như khi thiếu.
export function parseBucAccounts(header: string | null): QuotaObservation["accounts"] {
  const parsed = bucHeaderSchema.safeParse(decodeJson(header));
  if (!parsed.success) return [];

  return Object.entries(parsed.data).map(([key, entries]) => {
    let usagePercent = 0;
    let regainMinutes: number | null = null;
    for (const entry of entries) {
      const usage = maxMetric(entry);
      if (usage !== null && usage > usagePercent) usagePercent = usage;
      const regain = entry.estimated_time_to_regain_access;
      if (regain !== undefined && regain > 0 && (regainMinutes === null || regain > regainMinutes)) {
        regainMinutes = regain;
      }
    }
    const accountExternalId = key.startsWith(ACCOUNT_PREFIX) ? key.slice(ACCOUNT_PREFIX.length) : key;
    return { accountExternalId, usagePercent, regainMinutes };
  });
}
