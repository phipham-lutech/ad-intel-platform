const CUSTOMER_ID_LENGTH = 10;
const SEPARATORS = /[-\s]/g;
const DIGITS_ONLY = new RegExp(`^\\d{${String(CUSTOMER_ID_LENGTH)}}$`);

// Bỏ dấu gạch và khoảng trắng; chỉ đúng 10 chữ số mới là mã khách hàng Google Ads hợp lệ.
export function normalizeCustomerId(raw: string): string | null {
  const digits = raw.replace(SEPARATORS, "");
  return DIGITS_ONLY.test(digits) ? digits : null;
}
