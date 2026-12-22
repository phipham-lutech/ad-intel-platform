// Phiên bản Marketing API của TikTok — pin MỘT chỗ duy nhất, nơi khác không được tự viết "v1.3".
export const TIKTOK_API_VERSION = "v1.3";

export const TIKTOK_API_BASE_URL = "https://business-api.tiktok.com/open_api";

export const TIKTOK_REQUEST_TIMEOUT_MS = 30_000;

export function tiktokApiUrl(path: string): string {
  return `${TIKTOK_API_BASE_URL}/${TIKTOK_API_VERSION}/${path}`;
}
