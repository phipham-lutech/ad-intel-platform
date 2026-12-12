export interface TiktokAppCredentials {
  readonly appId: string;
  readonly secret: string;
}

// Kết quả đổi mã uỷ quyền. `accessToken` không bao giờ được log hay trả ra API.
export interface TiktokGrantResult {
  readonly accessToken: string;
  readonly scopes: number[];
}
