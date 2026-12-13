import { TiktokPlatformError } from "@adintel/platform-clients";
import { z } from "zod";

import type { TiktokRead } from "./ports";

export const MAX_LIST_PAGES = 5_000;

const listSchema = z.object({
  list: z.array(z.record(z.string(), z.unknown())),
  page_info: z.unknown().optional(),
});

const pageInfoSchema = z.object({ total_page: z.number().int().nonnegative() });

// Walks a TikTok `page`/`page_size` list endpoint to its last page. TikTok announces the page count in
// page_info.total_page; without it (seen on some endpoints) the first short page is the last one.
export async function* listPages(
  read: TiktokRead,
  path: string,
  query: Record<string, string>,
  pageSize: number,
): AsyncGenerator<Record<string, unknown>[]> {
  for (let page = 1; ; page += 1) {
    if (page > MAX_LIST_PAGES) {
      throw new Error(`${path} returned more than ${String(MAX_LIST_PAGES)} pages`);
    }
    const data = await read(path, { ...query, page: String(page), page_size: String(pageSize) });
    const parsed = listSchema.safeParse(data);
    if (!parsed.success) {
      throw new TiktokPlatformError("TIKTOK_UNAVAILABLE", { note: `${path} trả dữ liệu không phải danh sách` });
    }
    yield parsed.data.list;
    const info = pageInfoSchema.safeParse(parsed.data.page_info);
    if (info.success ? page >= info.data.total_page : parsed.data.list.length < pageSize) {
      return;
    }
  }
}
