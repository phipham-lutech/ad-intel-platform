import { z } from "zod";

import { type ClientLogger, type FetchLike, silentLogger } from "../http";
import {
  GOOGLE_ADS_API_VERSION,
  GOOGLE_ADS_BASE_URL,
  GOOGLE_OPERATION_BUDGET_MS,
  GOOGLE_PROBE_MAX_CANDIDATES,
  GOOGLE_SEARCH_MAX_PAGES,
  customerClientProbeQuery,
} from "./config";
import { normalizeCustomerId } from "./customer-id";
import { GooglePlatformError, type ServiceAccountKey } from "./errors";
import { type HttpResult, failureFrom, sendJson } from "./http";

import type { GoogleTokenProvider } from "./token-provider";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

// Mã khách hàng Google luôn đúng 10 chữ số; tên resource sai dạng bị bỏ, không đi vào đường dẫn URL.
const ACCESSIBLE_RESOURCE_NAME = /^customers\/(\d{10})$/;

const accessibleCustomersSchema = z.object({ resourceNames: z.array(z.string()).optional() });
const searchPageSchema = z.object({
  results: z.array(z.unknown()).optional(),
  nextPageToken: z.string().optional(),
});

export interface GoogleApiRequest {
  readonly path: string;
  readonly method: "GET" | "POST";
  readonly loginCustomerId?: string;
  readonly body?: unknown;
}

export interface GoogleSearchRequest {
  readonly customerId: string;
  readonly loginCustomerId: string;
  readonly query: string;
  // Mốc epoch ms mà quá đó thì ngừng thay vì xin thêm trang; mặc định `GOOGLE_OPERATION_BUDGET_MS` kể từ lúc gọi.
  readonly deadline?: number;
  // Lý do ném khi Google từ chối dứt khoát (403/404); bỏ trống = coi như lỗi API thường.
  readonly onRefusal?: GooglePlatformError["reason"];
}

export interface GoogleAdsClientDeps {
  readonly tokens: GoogleTokenProvider;
  readonly fetch?: FetchLike;
  readonly logger?: ClientLogger;
  // Google Ads API đòi header `developer-token`; chưa xác minh được ở môi trường này nên để tuỳ chọn.
  readonly developerToken?: string;
}

function customerIdOf(value: string): string {
  const id = normalizeCustomerId(value);
  if (id === null) throw new GooglePlatformError("GOOGLE_MCC_NOT_ACCESSIBLE");
  return id;
}

// Chỉ 403 (không có quyền với tài khoản này) và 404 (không có tài khoản này) là Google trả lời dứt khoát "không thấy".
// 400 là truy vấn của ta sai, 401/408/429 là lỗi tạm hay lỗi token: không được đọc thành "không thấy".
export function isDefiniteRefusal(status: number): boolean {
  return status === HTTP_FORBIDDEN || status === HTTP_NOT_FOUND;
}

// Client Google Ads chỉ đọc: liệt kê tài khoản truy cập được và `googleAds:search` có phân trang.
export class GoogleAdsClient {
  private readonly tokens: GoogleTokenProvider;
  private readonly fetchImpl: FetchLike;
  private readonly logger: ClientLogger;
  private readonly developerToken: string | undefined;

  constructor(deps: GoogleAdsClientDeps) {
    this.tokens = deps.tokens;
    this.fetchImpl = deps.fetch ?? fetch;
    this.logger = deps.logger ?? silentLogger;
    this.developerToken = deps.developerToken;
  }

  async listAccessibleCustomers(organizationId: string, key: ServiceAccountKey): Promise<string[]> {
    const result = await this.call(organizationId, key, { method: "GET", path: "customers:listAccessibleCustomers" });
    if (!result.ok) throw failureFrom(result, this.logger, "API");
    const parsed = accessibleCustomersSchema.safeParse(result.body);
    if (!parsed.success) throw this.unusableResponse();
    return (parsed.data.resourceNames ?? []).flatMap((name) => {
      const id = ACCESSIBLE_RESOURCE_NAME.exec(name)?.[1];
      return id === undefined ? [] : [id];
    });
  }

  // MCC người dùng nhập có thể là MCC con, không được thêm trực tiếp cho service account. Header `login-customer-id`
  // phải là MCC được thêm trực tiếp mà từ đó thấy được MCC đích: chính nó nếu có trong danh sách truy cập được, nếu
  // không thì MCC đầu tiên (trong trần dò) mà truy vấn `customer_client` thấy nó. Không MCC nào thấy ⇒ không truy cập
  // được.
  async resolveLoginCustomerId(organizationId: string, key: ServiceAccountKey, managerId: string): Promise<string> {
    const target = customerIdOf(managerId);
    const deadline = Date.now() + GOOGLE_OPERATION_BUDGET_MS;
    const accessible = await this.listAccessibleCustomers(organizationId, key);
    if (accessible.includes(target)) return target;
    if (accessible.length > GOOGLE_PROBE_MAX_CANDIDATES) {
      const probed = String(GOOGLE_PROBE_MAX_CANDIDATES);
      this.logger.warn(`Google API: ${String(accessible.length)} tài khoản truy cập được, chỉ dò ${probed}`);
    }
    for (const candidate of accessible.slice(0, GOOGLE_PROBE_MAX_CANDIDATES)) {
      if (await this.canSee(organizationId, key, candidate, target, deadline)) return candidate;
    }
    throw new GooglePlatformError("GOOGLE_MCC_NOT_ACCESSIBLE");
  }

  // Đi hết `nextPageToken`. Chạm trần số trang hoặc hết hạn thao tác thì ném, không trả kết quả bị cắt.
  async search(organizationId: string, key: ServiceAccountKey, request: GoogleSearchRequest): Promise<unknown[]> {
    const customerId = customerIdOf(request.customerId);
    const loginCustomerId = customerIdOf(request.loginCustomerId);
    const deadline = request.deadline ?? Date.now() + GOOGLE_OPERATION_BUDGET_MS;
    const rows: unknown[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < GOOGLE_SEARCH_MAX_PAGES; page += 1) {
      this.assertWithinBudget(deadline);
      const result = await this.call(organizationId, key, {
        method: "POST",
        path: `customers/${customerId}/googleAds:search`,
        loginCustomerId,
        body: { query: request.query, ...(pageToken === undefined ? {} : { pageToken }) },
      });
      if (!result.ok) {
        if (request.onRefusal !== undefined && isDefiniteRefusal(result.status)) {
          this.logger.info(`Google API: truy vấn bị từ chối, HTTP ${String(result.status)}`);
          throw new GooglePlatformError(request.onRefusal);
        }
        throw failureFrom(result, this.logger, "API");
      }
      const parsed = searchPageSchema.safeParse(result.body);
      if (!parsed.success) throw this.unusableResponse();
      rows.push(...(parsed.data.results ?? []));
      pageToken = parsed.data.nextPageToken;
      if (pageToken === undefined || pageToken === "") return rows;
    }
    this.logger.warn(`Google API: chạm trần ${String(GOOGLE_SEARCH_MAX_PAGES)} trang, bỏ kết quả`);
    throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
  }

  // Token có thể bị Google thu hồi trước hạn: gặp 401 thì bỏ ĐÚNG token vừa bị từ chối khỏi cache (lượt khác đã đổi
  // token mới thì giữ nguyên), lấy token mới, thử đúng một lần nữa.
  async call(organizationId: string, key: ServiceAccountKey, request: GoogleApiRequest): Promise<HttpResult> {
    const firstToken = await this.tokens.tokenFor(organizationId, key);
    const first = await this.send(firstToken, request);
    if (first.status !== HTTP_UNAUTHORIZED) return first;
    this.tokens.invalidate(organizationId, key, firstToken);
    return this.send(await this.tokens.tokenFor(organizationId, key), request);
  }

  private async canSee(
    organizationId: string,
    key: ServiceAccountKey,
    candidate: string,
    target: string,
    deadline: number,
  ): Promise<boolean> {
    try {
      const rows = await this.search(organizationId, key, {
        customerId: candidate,
        loginCustomerId: candidate,
        query: customerClientProbeQuery(target),
        deadline,
        onRefusal: "GOOGLE_MCC_NOT_ACCESSIBLE",
      });
      return rows.length > 0;
    } catch (error) {
      if (error instanceof GooglePlatformError && error.reason === "GOOGLE_MCC_NOT_ACCESSIBLE") return false;
      throw error;
    }
  }

  private assertWithinBudget(deadline: number): void {
    if (Date.now() <= deadline) return;
    this.logger.warn(`Google API: quá ${String(GOOGLE_OPERATION_BUDGET_MS)} ms cho một thao tác, dừng`);
    throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
  }

  private send(accessToken: string, request: GoogleApiRequest): Promise<HttpResult> {
    return sendJson(
      this.fetchImpl,
      `${GOOGLE_ADS_BASE_URL}/${GOOGLE_ADS_API_VERSION}/${request.path}`,
      {
        method: request.method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(this.developerToken === undefined ? {} : { "developer-token": this.developerToken }),
          ...(request.body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(request.loginCustomerId === undefined ? {} : { "login-customer-id": request.loginCustomerId }),
        },
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      },
      this.logger,
      "API",
    );
  }

  private unusableResponse(): GooglePlatformError {
    this.logger.warn("Google API: câu trả lời sai hình dạng");
    return new GooglePlatformError("GOOGLE_UNAVAILABLE");
  }
}
