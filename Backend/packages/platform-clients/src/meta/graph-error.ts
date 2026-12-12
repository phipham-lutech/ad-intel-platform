import { UpstreamError } from "../errors";

import type { MetaErrorKind } from "./error-ref";
import type { QuotaScope } from "./quota";

// Mã Meta dùng khi tạm chặn ghi theo hành vi ("deemed abusive"). Khác quota: Meta không báo giờ mở lại và gọi tiếp lúc
// đang bị chặn có thể kéo dài thời gian chặn — nên không thử lại.
const BEHAVIOR_BLOCK_CODES: ReadonlySet<number> = new Set([368]);

// Lưới an toàn khi mã chặn chưa biết: thông điệp "temporarily blocked" của Meta.
const BEHAVIOR_BLOCK_MESSAGE = /temporarily blocked/i;

// Phân loại lỗi quyết định retry hay không — retry lỗi PERMANENT chỉ tốn quota BUC. Bộ giá trị khai một chỗ ở
// `./error-ref` (module khác lưu và đọc lại nó), ở đây chỉ đặt tên theo ngữ cảnh graph.
export type GraphErrorKind = MetaErrorKind;

// Token hỏng/hết hạn/bị thu hồi: người dùng phải nối lại tài khoản, retry vô nghĩa.
const AUTH_CODES = new Set([102, 190, 200, 294]);

// Gồm cả dải 80000–80009 (rate limit theo từng edge của Marketing API).
const RATE_LIMIT_CODES = new Set([
  4, 17, 32, 613, 80_000, 80_001, 80_002, 80_003, 80_004, 80_005, 80_006, 80_007, 80_008, 80_009,
]);

// "Unknown error" và "Service temporarily unavailable" của Graph — thử lại thường thành công.
const TRANSIENT_CODES = new Set([1, 2]);

// Mã 1 dùng chung cho "unknown error" và "Please reduce the amount of data you're asking for" (payload quá nặng,
// vd ad set kèm `targeting`). Loại sau KHÔNG retry y nguyên được — `paginate` giảm `limit` rồi gọi lại.
const PAYLOAD_TOO_LARGE = /reduce the amount of data/i;

// Thông điệp "temporarily blocked" — lưới an toàn khi mã chặn chưa biết (xem `meta-call-guard.limits`). Mã chặn đã
// biết (`BEHAVIOR_BLOCK_CODES`) kiểm riêng, trước mã quota.
function hasBehaviorBlockMessage(texts: readonly (string | undefined)[]): boolean {
  return texts.some((text) => text !== undefined && BEHAVIOR_BLOCK_MESSAGE.test(text));
}

// `userMessage` = `error_user_title` + `error_user_msg` của Meta. Chỉ phần kiểm chặn hành vi đọc nó: sự cố 24–25/10
// có `message` là "Application does not have permission for this action", còn "temporarily blocked" nằm ở
// `error_user_msg` — chỉ đọc `message` là lỗi đó rơi về AUTH (mã 200) hay PERMANENT (mã 10).
export function classify(
  code: number | undefined,
  _subcode: number | undefined,
  httpStatus: number,
  message?: string,
  userMessage?: string,
): GraphErrorKind {
  if (code !== undefined && BEHAVIOR_BLOCK_CODES.has(code)) return "BEHAVIOR_BLOCK";
  // Mã quota thắng chữ "temporarily blocked": thông điệp quota của Meta cũng có thể chứa chữ đó, và lỗi quota phải
  // giữ đường hoãn chờ quota hồi của hàng đợi đăng — xếp nhầm vào chặn hành vi là dừng hẳn lượt đăng.
  if (code !== undefined && RATE_LIMIT_CODES.has(code)) return "RATE_LIMIT";
  // Phải đứng trước AUTH: lỗi chặn có thể mang mã 200 (nằm trong AUTH_CODES) — xếp nhầm vào AUTH là bắt người dùng
  // nối lại token đang còn tốt, trong khi việc cần làm là ngừng ghi (spec §3.4.1).
  if (hasBehaviorBlockMessage([message, userMessage])) return "BEHAVIOR_BLOCK";
  if (code !== undefined && AUTH_CODES.has(code)) return "AUTH";
  if (code === 1 && message !== undefined && PAYLOAD_TOO_LARGE.test(message)) return "PAYLOAD_TOO_LARGE";
  if (code !== undefined && TRANSIENT_CODES.has(code)) return "TRANSIENT";
  if (httpStatus === 429) return "RATE_LIMIT";
  if (httpStatus >= 500) return "TRANSIENT";
  return "PERMANENT";
}

export class GraphApiError extends UpstreamError {
  constructor(
    message: string,
    readonly kind: GraphErrorKind,
    readonly metaCode: number | undefined,
    readonly subcode: number | undefined,
    readonly httpStatus: number,
    // Mã truy vết của Meta để gửi kèm khi cần hỗ trợ; không chứa bí mật nên giữ nguyên. `null` khi Meta không gửi.
    readonly fbtraceId: string | null = null,
    // Câu thô của Meta (`error.message`, nối ` — error_user_msg` nếu có) — không tiền tố "Graph API", không
    // fbtrace_id như `message` (chuỗi cho log). Chi tiết gửi người dùng đọc field này; `null` khi lỗi không đến từ
    // body Graph (lỗi mạng, lỗi dựng tay) ⇒ nơi đọc rơi về `message`.
    readonly metaMessage: string | null = null,
  ) {
    super(message);
  }

  // `BEHAVIOR_BLOCK` không retryable: gọi lại lúc đang bị chặn chỉ kéo dài thời gian chặn.
  get retryable(): boolean {
    return this.kind === "TRANSIENT" || this.kind === "RATE_LIMIT";
  }
}

// Dải mã rate limit theo từng edge của Marketing API — tính trên quota BUC của một ad account.
const ACCOUNT_QUOTA_MIN = 80_000;
const ACCOUNT_QUOTA_MAX = 80_009;

// Mã 17 "User request limit reached": quota theo người dùng của token.
const USER_QUOTA_CODE = 17;

// Lỗi quota thuộc phạm vi nào. Mã 4, 32, 613, HTTP 429 không mã và mọi mã lạ đều quy về `APP`: đoán hẹp
// (chỉ một account) mà sai thì các account khác cứ gọi tiếp và kéo dài thời gian cả app bị chặn; đoán rộng mà
// sai thì chỉ chờ thừa.
export function quotaScopeOf(metaCode: number | undefined): QuotaScope {
  if (metaCode !== undefined && metaCode >= ACCOUNT_QUOTA_MIN && metaCode <= ACCOUNT_QUOTA_MAX) return "ACCOUNT";
  if (metaCode === USER_QUOTA_CODE) return "USER";
  return "APP";
}

export interface MetaQuotaErrorInit {
  readonly message: string;
  readonly metaCode: number | undefined;
  readonly subcode: number | undefined;
  readonly httpStatus: number;
  // Không bắt buộc để các chỗ dựng lỗi quota sẵn có (test, script) không phải sửa; thiếu ⇒ `null`.
  readonly fbtraceId?: string | null;
  // Câu thô của Meta — xem `GraphApiError.metaMessage`; thiếu ⇒ `null`.
  readonly metaMessage?: string | null;
  readonly scope: QuotaScope;
  // Chỉ có khi `scope === "ACCOUNT"` và biết account nào; không kèm tiền tố `act_`.
  readonly accountExternalId: string | null;
  readonly retryAt: Date | null;
  readonly retryAtIsEstimate: boolean;
  // Mốc để tính `retryAfterMs` — truyền vào thay vì đọc đồng hồ, để test cố định được.
  readonly now: Date;
}

// Lỗi quota của Meta kèm phạm vi và giờ gọi lại được. `kind` luôn `RATE_LIMIT`, nên mọi chỗ đang xử lý
// `GraphApiError` theo `kind`/`retryable`/`isRetryableWrite` vẫn chạy y như cũ; chỗ nào cần biết chờ bao lâu
// thì kiểm `instanceof MetaQuotaError`.
export class MetaQuotaError extends GraphApiError {
  readonly scope: QuotaScope;
  readonly accountExternalId: string | null;
  readonly retryAt: Date | null;
  readonly retryAtIsEstimate: boolean;
  // Tương đối với `now` lúc tạo lỗi, không âm; `null` khi không biết giờ gọi lại.
  readonly retryAfterMs: number | null;

  constructor(init: MetaQuotaErrorInit) {
    super(
      init.message,
      "RATE_LIMIT",
      init.metaCode,
      init.subcode,
      init.httpStatus,
      init.fbtraceId ?? null,
      init.metaMessage ?? null,
    );
    this.scope = init.scope;
    this.accountExternalId = init.accountExternalId;
    this.retryAt = init.retryAt;
    this.retryAtIsEstimate = init.retryAtIsEstimate;
    this.retryAfterMs = init.retryAt === null ? null : Math.max(0, init.retryAt.getTime() - init.now.getTime());
  }
}

// An toàn để **nơi gọi** thử lại sau — cho **đường GHI**, hẹp hơn `retryable` của đường đọc.
//
// `RATE_LIMIT` an toàn: Meta từ chối request *trước khi* xử lý, nên chắc chắn chưa có gì được áp dụng. Nhưng
// `GraphApiClient` không tự thử lại nó: ném ngay `MetaQuotaError` để nơi gọi chờ tới giờ mở lại — thử lại lúc
// đang bị chặn chỉ đốt thêm quota.
// `TRANSIENT` (HTTP 5xx, mã 1/2) thì **không**: Meta có thể đã nhận và áp dụng rồi mới hỏng lúc trả lời —
// retry là áp dụng thay đổi hai lần, mà với ngân sách quảng cáo đó là tiền thật. Trường hợp này để lỗi
// ném ra và giao cho job đối soát hỏi lại Meta trạng thái thật, thay vì đoán.
//
// Lỗi mạng trước khi gửi xong vẫn retry được, nhưng nhánh đó xử lý riêng ở `post()` (không có HTTP status
// để phân loại nên không đi qua hàm này).
export function isRetryableWrite(error: GraphApiError): boolean {
  // `httpStatus === 0` là lỗi do client dựng (chưa có phản hồi nào của Meta): `sendPost` đã phân loại
  // TRANSIENT = request chưa rời máy. Còn TRANSIENT **có** httpStatus là 5xx của Meta — lúc đó Meta đã
  // nhận và có thể đã áp dụng, không được retry.
  if (error.kind === "TRANSIENT") return error.httpStatus === 0;
  return error.kind === "RATE_LIMIT";
}

// Full jitter (AWS Architecture Blog): trải đều trong [0, 2^attempt * 1s].
// Jitter là bắt buộc — nhiều worker retry cùng nhịp sẽ dồn Meta đúng một thời điểm.
export function backoffMs(attempt: number, maxMs = 60_000): number {
  return Math.floor(Math.random() * Math.min(maxMs, 1_000 * 2 ** attempt));
}
