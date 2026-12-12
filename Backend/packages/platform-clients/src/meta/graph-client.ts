import { setTimeout as delay } from "node:timers/promises";

import { type ClientLogger, type FetchLike, silentLogger } from "../http";
import { appSecretProof } from "./app-secret-proof";
import { parseBucUsage } from "./buc-throttle";
import { type MetaGraphConfig, DEFAULT_GRAPH_API_VERSION, graphUrl } from "./config";
import { backoffMs, GraphApiError, MetaQuotaError } from "./graph-error";
import { buildGraphError } from "./graph-error-builder";
import { type QuotaObservation, SLOW_AT_PERCENT } from "./quota";
import { parseAppUsage, parseBucAccounts } from "./quota-usage";

import type { MetaCredential } from "./credential";

const APP_USAGE_HEADER = "x-app-usage";
const BUC_HEADER = "x-business-use-case-usage";
// Header quota chỉ vài chục ký tự; cắt để một header lạ không làm phình log.
const RAW_HEADER_LOG_MAX = 500;

export interface GraphClientOptions {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  // Trần thời gian mỗi request. Không có trần thì một kết nối treo giữ worker mãi.
  readonly timeoutMs: number;
  // Đồng hồ cho giờ đo quota và giờ mở lại — chỉ test truyền vào để cố định; mặc định `new Date()`.
  readonly now: () => Date;
}

export interface QuotaRecorder {
  record(observation: QuotaObservation): Promise<void>;
}

export interface GraphApiClientDeps {
  readonly config?: MetaGraphConfig;
  readonly fetch?: FetchLike;
  readonly logger?: ClientLogger;
  readonly recorder?: QuotaRecorder;
  readonly options?: Partial<GraphClientOptions>;
}

const DEFAULT_OPTIONS: GraphClientOptions = {
  maxRetries: 3,
  baseDelayMs: 1_000,
  timeoutMs: 30_000,
  now: () => new Date(),
};

// Lỗi không có response (mạng / hết giờ). Chỉ giữ `error.name`: message của undici có thể kèm URL chứa token.
function networkFailure(error: unknown): GraphApiError {
  const name = error instanceof Error ? error.name : "UnknownError";
  return new GraphApiError(`Không gọi được Graph API (${name})`, "TRANSIENT", undefined, undefined, 0);
}

// Client có tự thử lại lỗi này không. `RATE_LIMIT` vẫn `retryable` — nơi gọi được thử lại **sau khi chờ** — nhưng
// client không tự thử: mỗi lần gọi lại lúc đang bị chặn đều tính vào quota.
function retriesItself(error: GraphApiError): boolean {
  return error.retryable && error.kind !== "RATE_LIMIT";
}

// Client Graph API chỉ đọc. Lỗi quota (`RATE_LIMIT`) không thử lại ở đây mà ném ngay `MetaQuotaError`: thử lại khi
// đang bị chặn chỉ đốt thêm quota dùng chung. Nơi gọi tự quyết chờ hay dừng.
export class GraphApiClient {
  private readonly config: MetaGraphConfig;
  private readonly fetchImpl: FetchLike;
  private readonly logger: ClientLogger;
  private readonly recorder: QuotaRecorder | undefined;
  private readonly options: GraphClientOptions;

  constructor(deps: GraphApiClientDeps = {}) {
    this.config = deps.config ?? { version: DEFAULT_GRAPH_API_VERSION };
    this.fetchImpl = deps.fetch ?? fetch;
    this.logger = deps.logger ?? silentLogger;
    this.recorder = deps.recorder;
    this.options = { ...DEFAULT_OPTIONS, ...deps.options };
  }

  async get<T>(path: string, params: Record<string, string>, credential: MetaCredential): Promise<T> {
    const url = this.buildUrl(path, params, credential);
    let last: GraphApiError | undefined;

    for (let attempt = 0; attempt <= this.options.maxRetries; attempt += 1) {
      const response = await this.send(url);
      if (response instanceof GraphApiError) {
        last = response;
      } else {
        const body: unknown = await response.json().catch(() => ({}));
        const failure = this.failureOf(response, body, path, credential.appId);
        if (failure === null) return body as T;
        last = failure;
        if (!retriesItself(last)) throw last;
      }

      if (attempt < this.options.maxRetries) {
        await delay(this.options.baseDelayMs === 0 ? 0 : backoffMs(attempt));
      }
    }

    throw last ?? new GraphApiError("Graph API không phản hồi", "TRANSIENT", undefined, undefined, 0);
  }

  private async send(url: string): Promise<Response | GraphApiError> {
    try {
      return await this.fetchImpl(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      return networkFailure(error);
    }
  }

  // Token nằm trong query string ⇒ URL này TUYỆT ĐỐI không được log.
  private buildUrl(path: string, params: Record<string, string>, credential: MetaCredential): string {
    const url = new URL(graphUrl(this.config, path));
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    url.searchParams.set("access_token", credential.token);
    url.searchParams.set("appsecret_proof", appSecretProof(credential.token, credential.appSecret));
    return url.toString();
  }

  // Đọc quota của MỌI response — kể cả response lỗi, và trước khi vòng retry quyết thử lại — rồi trả lỗi của nó;
  // `null` = response OK. Response lỗi quota chính là lúc ảnh chụp quota cần nhất.
  private failureOf(response: Response, body: unknown, path: string, appId: string): GraphApiError | null {
    const now = this.options.now();
    const error = response.ok ? null : buildGraphError(body, response, path, now);
    this.observe(response, error, now, appId);
    this.logOverHundred(response, path, appId);
    if (error === null) this.warnIfNearLimit(response);
    return error;
  }

  // Gửi quan sát quota cho kho, không chờ: quota là thông tin phụ, kho chậm hay hỏng không được làm chậm hay hỏng lời
  // gọi Meta.
  private observe(response: Response, error: GraphApiError | null, now: Date, appId: string): void {
    if (this.recorder === undefined) return;
    const observation: QuotaObservation = {
      appId,
      measuredAt: now,
      appUsagePercent: parseAppUsage(response.headers.get(APP_USAGE_HEADER)),
      accounts: parseBucAccounts(response.headers.get(BUC_HEADER)),
      blocked: blockedOf(error),
    };
    void this.recorder.record(observation).catch((cause: unknown) => {
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.logger.warn(`Không ghi được ảnh chụp quota Meta: ${reason}`);
    });
  }

  // Meta từng báo `x-app-usage` hàng nghìn % trong response thành công, trong khi code coi 100 là trần. Log header thô
  // (chỉ số liệu, không bí mật) kèm app và path để biết chỉ số nào, app nào vượt. Path không mang token.
  private logOverHundred(response: Response, path: string, appId: string): void {
    const raw = response.headers.get(APP_USAGE_HEADER);
    const usage = parseAppUsage(raw);
    if (raw === null || usage === null || usage <= 100) return;
    const header = raw.slice(0, RAW_HEADER_LOG_MAX);
    const where = `app ${appId}, path ${path}, HTTP ${String(response.status)}`;
    this.logger.warn(`x-app-usage vượt 100% (${String(usage)}%) — ${where}: ${header}`);
  }

  private warnIfNearLimit(response: Response): void {
    const appUsage = parseAppUsage(response.headers.get(APP_USAGE_HEADER));
    if (appUsage !== null && appUsage >= SLOW_AT_PERCENT) {
      this.logger.warn(
        `Quota ứng dụng Meta đã dùng ${String(appUsage)}% (ngưỡng ${String(SLOW_AT_PERCENT)}%) — nên giảm tốc`,
      );
    }
    const usage = parseBucUsage(response.headers.get(BUC_HEADER));
    if (usage >= SLOW_AT_PERCENT) {
      this.logger.warn(`Business use case usage ${String(usage)}% (ngưỡng ${String(SLOW_AT_PERCENT)}%) — nên giảm tốc`);
    }
  }
}

function blockedOf(error: GraphApiError | null): QuotaObservation["blocked"] {
  if (!(error instanceof MetaQuotaError)) return null;
  return {
    scope: error.scope,
    accountExternalId: error.accountExternalId,
    regainAt: error.retryAt,
    regainAtIsEstimate: error.retryAtIsEstimate,
  };
}
