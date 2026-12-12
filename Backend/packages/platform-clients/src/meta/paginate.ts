import { z } from "zod";

import { UpstreamError } from "../errors";
import { type ClientLogger, silentLogger } from "../http";
import { GraphApiError } from "./graph-error";

import type { MetaCredential } from "./credential";

// Khung phân trang của Graph API. `paging.cursors.after` bị nuốt ở đây, không leak ra nơi gọi.
export const pagedSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    paging: z
      .object({ cursors: z.object({ after: z.string().optional() }).optional(), next: z.string().optional() })
      .optional(),
  });

export interface GraphGetter {
  get<T>(path: string, params: Record<string, string>, credential: MetaCredential): Promise<T>;
}

export const MIN_PAGE_LIMIT = 5;
const DEFAULT_LIMIT = 100;

export interface PaginateOptions<T extends z.ZodType> {
  readonly path: string;
  readonly fields: readonly string[];
  readonly item: T;
  readonly credential: MetaCredential;
  readonly maxPages: number;
  readonly limit?: number;
  // Tham số thêm gửi kèm **mọi** trang, kể cả trang `after` — vd `filtering` của `advideos`: rơi ở trang sau
  // là trang đó trả video ngoài lô. Không đè được `fields`/`limit`/`after`: cursor do hàm này quản lý.
  readonly params?: Readonly<Record<string, string>>;
  // Chạm `maxPages` khi Meta vẫn còn trang thì làm gì. Mặc định `"warn"`: dữ liệu sync thiếu một phần
  // vẫn dùng được và lượt sau bù. `"throw"` cho nơi mà danh sách thiếu là SAI chứ không chỉ thiếu —
  // vd `fetchMine`: account bị cắt sẽ bị token sau "nhận" về kết nối khác.
  readonly onTruncate?: "warn" | "throw";
}

// Đi hết `paging.next` của một edge. **Cursor của Meta chết tại đây** — trả mảng bản ghi raw đã validate,
// không trả cursor (L6 + domain-model §14).
//
// - Meta báo payload quá nặng ⇒ chia đôi `limit` (tối thiểu `MIN_PAGE_LIMIT`), gọi lại cùng cursor.
// - Chạm `maxPages` khi Meta vẫn còn trang ⇒ warn (dữ liệu bị cắt phải để lại dấu vết), hoặc ném
//   `UpstreamError` khi `onTruncate: "throw"`.
export async function paginate<T extends z.ZodType>(
  client: GraphGetter,
  opts: PaginateOptions<T>,
  logger: ClientLogger = silentLogger,
): Promise<z.infer<T>[]> {
  const schema = pagedSchema(opts.item);
  const items: z.infer<T>[] = [];
  let limit = opts.limit ?? DEFAULT_LIMIT;
  let after: string | undefined;
  let pages = 0;

  while (pages < opts.maxPages) {
    const params: Record<string, string> = {
      ...opts.params,
      fields: opts.fields.join(","),
      limit: String(limit),
      ...(after === undefined ? {} : { after }),
    };

    let response: unknown;
    try {
      response = await client.get<unknown>(opts.path, params, opts.credential);
    } catch (error) {
      if (error instanceof GraphApiError && error.kind === "PAYLOAD_TOO_LARGE" && limit > MIN_PAGE_LIMIT) {
        limit = Math.max(MIN_PAGE_LIMIT, Math.floor(limit / 2));
        logger.warn(`${opts.path}: Meta báo payload quá nặng — giảm limit còn ${String(limit)}`);
        continue;
      }
      throw error;
    }

    const parsed = schema.parse(response);
    items.push(...parsed.data);
    pages += 1;

    after = parsed.paging?.cursors?.after;
    if (parsed.paging?.next === undefined || after === undefined) return items;
  }

  if (opts.onTruncate === "throw") {
    throw new UpstreamError(
      `Danh sách ${opts.path} từ Meta dài hơn giới hạn META_MAX_PAGES=${String(opts.maxPages)} trang — ` +
        "dừng lại thay vì dùng một danh sách thiếu",
    );
  }
  logger.warn(
    `${opts.path}: chạm META_MAX_PAGES=${String(opts.maxPages)}, dừng ở ${String(items.length)} bản ghi, có thể thiếu`,
  );
  return items;
}
