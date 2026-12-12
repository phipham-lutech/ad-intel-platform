import { parseBucAccounts } from "./quota-usage";

// Trả về % quota cao nhất trong toàn header `x-business-use-case-usage`. Header thiếu hoặc hỏng → `0`:
// Meta không luôn gửi header này, coi đó là "sắp hết quota" sẽ chặn oan mọi request.
export function parseBucUsage(header: string | null | undefined): number {
  let max = 0;
  for (const account of parseBucAccounts(header ?? null)) {
    if (account.usagePercent > max) max = account.usagePercent;
  }
  return max;
}
