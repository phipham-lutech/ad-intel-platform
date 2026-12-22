// Phiên bản Google Ads API — pin ở đúng một chỗ này.
export const GOOGLE_ADS_API_VERSION = "v24";

export const GOOGLE_ADS_BASE_URL = "https://googleads.googleapis.com";

export const GOOGLE_ADS_SCOPE = "https://www.googleapis.com/auth/adwords";

// Mạng, 5xx, quá hạn này ⇒ `GOOGLE_UNAVAILABLE`.
export const GOOGLE_REQUEST_TIMEOUT_MS = 15_000;

// Thời sống của JWT ký gửi lên token endpoint — Google không nhận quá 1 giờ.
export const GOOGLE_JWT_LIFETIME_SECONDS = 3600;

// Thân phản hồi lớn hơn mức này bị bỏ. Một trang `googleAds:search` có tới 10.000 dòng và `pageSize` bị v24 từ chối,
// nên trang asset của tài khoản lớn (mỗi dòng mang URL ảnh) vượt 8 MB; 32 MB vẫn dưới trần payload của data-core.
export const GOOGLE_RESPONSE_MAX_BYTES = 32 * 1024 * 1024;

// Trần thời sống access token ta tin, bất kể `expires_in` Google nói gì (token thật sống 1 giờ).
export const GOOGLE_TOKEN_MAX_LIFETIME_SECONDS = 3600;

// Bỏ access token khỏi cache sớm hơn hạn thật chừng này, để không đem đi gọi một token sắp chết.
export const GOOGLE_TOKEN_EXPIRY_MARGIN_MS = 60_000;

// Trần số trang cho một truy vấn `googleAds:search`. Hết trang thật luôn dừng sớm hơn rất nhiều; trần chỉ chặn vòng lặp
// vô hạn nếu Google trả `nextPageToken` lặp. Chạm trần thì NÉM — dữ liệu bị cắt tệ hơn một lần báo lỗi.
export const GOOGLE_SEARCH_MAX_PAGES = 50;

// Tổng thời gian cho các request nối tiếp của MỘT thao tác; hết hạn ⇒ `GOOGLE_UNAVAILABLE`.
export const GOOGLE_OPERATION_BUDGET_MS = 120_000;

// Độ sâu cây tài khoản đọc một lượt (`customer_client.level <= …`): tài khoản nằm sâu hơn không được thấy.
export const GOOGLE_TREE_MAX_LEVEL = 3;

// Số tài khoản truy cập được tối đa đem đi dò từng cái khi tìm `login-customer-id`. Service account thật chỉ được thêm
// trực tiếp vào vài MCC gốc; vượt trần thì phần còn lại không dò và kết luận "không thấy".
export const GOOGLE_PROBE_MAX_CANDIDATES = 30;

// Dò xem một MCC có nằm dưới tài khoản đang hỏi không. `customerId` đã chuẩn hoá 10 chữ số.
export function customerClientProbeQuery(customerId: string): string {
  if (!/^\d{10}$/.test(customerId)) throw new Error("Mã khách hàng Google phải đúng 10 chữ số");
  return `SELECT customer_client.id FROM customer_client WHERE customer_client.id = ${customerId}`;
}
