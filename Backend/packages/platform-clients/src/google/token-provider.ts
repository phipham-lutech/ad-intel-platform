import { createHash } from "node:crypto";

import { z } from "zod";

import { type ClientLogger, type FetchLike, silentLogger } from "../http";
import { GOOGLE_TOKEN_EXPIRY_MARGIN_MS, GOOGLE_TOKEN_MAX_LIFETIME_SECONDS } from "./config";
import { GooglePlatformError, type ServiceAccountKey } from "./errors";
import { failureFrom, sendJson } from "./http";
import { signGoogleJwt } from "./jwt";

const JWT_BEARER_GRANT = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const MS_PER_SECOND = 1000;

const tokenResponseSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });

interface CachedToken {
  readonly fingerprint: string;
  readonly accessToken: string;
  readonly expiresAt: number;
}

// Vân tay của khoá, chỉ tính trong bộ nhớ để biết khoá đã đổi chưa — không lưu, không log.
function fingerprintOf(key: ServiceAccountKey): string {
  return createHash("sha256")
    .update(key.clientEmail)
    .update("\0")
    .update(key.tokenUri)
    .update("\0")
    .update(key.privateKey)
    .digest("hex");
}

// Một service account = một `client_email` trong tổ chức (unique `(organization_id, client_email)`).
function cacheKeyOf(organizationId: string, key: ServiceAccountKey): string {
  return `${organizationId}\0${key.clientEmail}`;
}

// Access token cache trong bộ nhớ theo **service account** (tổ chức + `client_email`) đến `hết hạn - 60 giây`. Không
// lưu DB. Hai kết nối dùng hai khoá khác nhau không đá token của nhau; thay secret của cùng service account thì vân tay
// khoá đổi nên token cũ bị bỏ dù chưa ai gọi `invalidate`.
export class GoogleTokenProvider {
  // `#`: token nằm trong bộ nhớ, không để lộ qua `provider["cache"]` hay dump object.
  readonly #cache = new Map<string, CachedToken>();
  readonly #inFlight = new Map<string, Promise<string>>();

  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly logger: ClientLogger = silentLogger,
  ) {}

  async tokenFor(organizationId: string, key: ServiceAccountKey): Promise<string> {
    const fingerprint = fingerprintOf(key);
    const cacheKey = cacheKeyOf(organizationId, key);
    const cached = this.#cache.get(cacheKey);
    if (cached?.fingerprint === fingerprint && cached.expiresAt > Date.now()) {
      return cached.accessToken;
    }

    const flightKey = `${organizationId}:${fingerprint}`;
    const running = this.#inFlight.get(flightKey);
    if (running !== undefined) return running;

    const exchange: Promise<string> = this.exchange(cacheKey, key, fingerprint).finally(() => {
      if (this.#inFlight.get(flightKey) === exchange) this.#inFlight.delete(flightKey);
    });
    this.#inFlight.set(flightKey, exchange);
    return exchange;
  }

  // Gọi khi Google Ads trả 401 cho token của khoá này (kèm `rejectedToken`), hoặc khi khoá vừa bị thay. Kèm
  // `rejectedToken` thì chỉ bỏ cache nếu cache còn đúng token đó: lượt khác đã đổi token mới thì không bỏ nhầm.
  invalidate(organizationId: string, key: ServiceAccountKey, rejectedToken?: string): void {
    const cacheKey = cacheKeyOf(organizationId, key);
    if (rejectedToken !== undefined && this.#cache.get(cacheKey)?.accessToken !== rejectedToken) return;
    this.#cache.delete(cacheKey);
  }

  // Tắt nền tảng: bỏ token của mọi service account trong tổ chức.
  invalidateOrganization(organizationId: string): void {
    const prefix = `${organizationId}\0`;
    for (const cacheKey of [...this.#cache.keys()]) {
      if (cacheKey.startsWith(prefix)) this.#cache.delete(cacheKey);
    }
  }

  private async exchange(cacheKey: string, key: ServiceAccountKey, fingerprint: string): Promise<string> {
    const assertion = signGoogleJwt(key, Math.floor(Date.now() / MS_PER_SECOND));
    const result = await sendJson(
      this.fetchImpl,
      key.tokenUri,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: JWT_BEARER_GRANT, assertion }).toString(),
      },
      this.logger,
      "TOKEN",
    );
    if (!result.ok) throw failureFrom(result, this.logger, "TOKEN");

    const parsed = tokenResponseSchema.safeParse(result.body);
    if (!parsed.success) {
      this.logger.warn("Google TOKEN: câu trả lời không có access_token dùng được");
      throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
    }
    const { access_token: accessToken, expires_in: expiresInSeconds } = parsed.data;
    const lifetimeSeconds = Math.min(expiresInSeconds, GOOGLE_TOKEN_MAX_LIFETIME_SECONDS);
    this.#cache.set(cacheKey, {
      fingerprint,
      accessToken,
      expiresAt: Date.now() + lifetimeSeconds * MS_PER_SECOND - GOOGLE_TOKEN_EXPIRY_MARGIN_MS,
    });
    return accessToken;
  }
}
