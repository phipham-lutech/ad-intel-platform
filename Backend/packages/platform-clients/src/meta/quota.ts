// Quota Graph API của Meta theo góc nhìn domain — không có tên header, không có JSON thô của Meta.
// Tầng `infrastructure/graph` đọc header rồi dịch sang các kiểu này; mọi nơi khác chỉ thấy kiểu ở đây.

// Quota bị chạm ở phạm vi nào:
// - `APP`: quota cả app (mã 4, 32, 613, HTTP 429 không mã) — chặn mọi account, mọi người dùng.
// - `ACCOUNT`: quota Business Use Case của một ad account (mã 80000–80009).
// - `USER`: quota theo người dùng/token (mã 17).
export type QuotaScope = "APP" | "ACCOUNT" | "USER";

// Trạng thái quota mới nhất của một phạm vi, đủ để quyết định có gọi Meta tiếp hay chờ.
export interface QuotaSnapshot {
  // 0..100+, số lớn nhất trong các chỉ số Meta báo (call_count, total_cputime, total_time).
  readonly usagePercent: number;
  // Meta đã thật sự từ chối request vì quota (không chỉ là dùng nhiều).
  readonly blocked: boolean;
  // Lúc dự kiến gọi lại được; `null` khi không biết.
  readonly regainAt: Date | null;
  // `true` khi `regainAt` là do mình ước lượng, không phải Meta báo.
  readonly regainAtIsEstimate: boolean;
  readonly measuredAt: Date;
}

// Những gì đọc được từ MỘT response (hoặc một lỗi quota) của Meta.
export interface QuotaObservation {
  // Meta App ID của thông tin xác thực đã dùng cho request (spec 2026-11-05 §5.5): `x-app-usage` là quota của **app
  // đó**, nên ảnh chụp app được ghi theo app này, không vào một ô chung.
  readonly appId: string;
  readonly measuredAt: Date;
  // `null` = response không có `x-app-usage` — khác với "đang dùng 0%".
  readonly appUsagePercent: number | null;
  readonly accounts: readonly { accountExternalId: string; usagePercent: number; regainMinutes: number | null }[];
  readonly blocked: {
    scope: QuotaScope;
    accountExternalId: string | null;
    regainAt: Date | null;
    regainAtIsEstimate: boolean;
  } | null;
}

// Thời gian chờ quota app hồi lại — là **ước lượng**, không phải số Meta báo.
// Quota app của Meta tính trên cửa sổ trượt 1 giờ và Meta không gửi giờ mở lại cho phạm vi này
// (khác BUC có `estimated_time_to_regain_access`). Chờ trọn một cửa sổ là mức bảo thủ: ngắn hơn thì
// dễ gọi lại khi vẫn đang bị chặn, mỗi lần như vậy lại kéo dài thời gian bị chặn.
export const APP_REGAIN_ESTIMATE_MS = 60 * 60_000;

// Lúc `now` có nên coi phạm vi này đang bị chặn không.
//
// - Chưa có ảnh chụp ⇒ không chặn: chưa đo thì không có căn cứ dừng việc của người dùng.
// - Chưa bị từ chối và dùng dưới 100% ⇒ không chặn, kể cả khi có `regainAt` (BUC luôn kèm số phút, cả lúc còn thấp).
// - Còn lại — đã bị Meta từ chối, hoặc chưa bị từ chối nhưng đã dùng ≥ 100% (request kế tiếp gần như chắc bị từ
//   chối) — thì chặn:
//   - có `regainAt` ⇒ tới `regainAt`. Đã qua mốc đó thì hết chặn, kể cả khi số % đo trước đó còn cao: số đó cũ hơn
//     giờ mở lại. BUC 100% mà Meta báo 23 phút thì chỉ chặn 23 phút, không phải cả cửa sổ ước lượng.
//   - không có `regainAt` ⇒ chỉ tới `measuredAt + APP_REGAIN_ESTIMATE_MS`. Meta tính quota trên cửa sổ trượt 1 giờ,
//     nên ảnh chụp cũ hơn một cửa sổ mà không ai đo lại thì không còn căn cứ chặn; giữ chặn tới hết TTL lưu ảnh chụp
//     là dừng việc của người dùng oan hàng giờ.
export function isBlockedNow(snapshot: QuotaSnapshot | null, now: Date): boolean {
  if (snapshot === null) return false;
  if (!snapshot.blocked && snapshot.usagePercent < 100) return false;
  return blockWindowOpen(snapshot, now);
}

// Quota **ứng dụng** (`x-app-usage`) chỉ chặn khi Meta đã thật sự từ chối (`blocked`), không theo số %.
//
// Header này đo Platform rate limit (200 × số người dùng/ngày của app, cửa sổ trượt 1 giờ). Lời gọi Marketing API
// không bị giới hạn đó chặn — Meta tính chúng theo BUC của từng ad account. Đo thật 25/11/2026: app báo 6790% mà
// tỉ lệ lỗi 0%, mọi lời gọi vẫn thành công; luật "≥ 100% là sắp bị từ chối" của `isBlockedNow` giữ hàng đợi đăng và
// đồng bộ oan, và mỗi số đo mới lại đẩy hạn chặn thêm một giờ. Số % vẫn được lưu và hiện ra để theo dõi.
//
// Hạn chặn giống `isBlockedNow`: tới `regainAt` nếu có, không thì một cửa sổ kể từ lúc đo.
export function isAppBlockedNow(snapshot: QuotaSnapshot | null, now: Date): boolean {
  if (!snapshot?.blocked) return false;
  return blockWindowOpen(snapshot, now);
}

function blockWindowOpen(snapshot: QuotaSnapshot, now: Date): boolean {
  if (snapshot.regainAt !== null) return snapshot.regainAt.getTime() > now.getTime();
  return now.getTime() < snapshot.measuredAt.getTime() + APP_REGAIN_ESTIMATE_MS;
}

// Từ 75% quota: cảnh báo sớm (cùng mốc việc nền bắt đầu chạy chậm), không chờ Meta từ chối.
export const SLOW_AT_PERCENT = 75;
