import { authErrors } from "../../../iam/auth/auth.errors";
import { CredentialRejectedError, PlatformUnavailableError } from "../../connections.errors";

import type { CredentialDraft } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { FetchLike } from "@adintel/platform-clients";

const TIMEOUT_MS = 15_000;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;

export function normalizeBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw authErrors.validation("secret.base_url");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username !== "" || url.password !== "") {
    throw authErrors.validation("secret.base_url");
  }
  return url.toString().replace(/\/+$/, "");
}

// The Enrichment Source contract (enrichment-creatives.v1) is GET /internal/v1/creatives with API key auth. One page of
// one item proves both the address and the key. The header name X-API-Key is our reading of "API key auth": the
// endpoint is built by EXT-001 in the other repository and has to accept it.
export class AdsManagementConnector implements PlatformConnector {
  constructor(private readonly fetchImpl: FetchLike) {}

  async validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const baseUrl = normalizeBaseUrl(draft.secret.base_url ?? "");
    const apiKey = draft.secret.api_key ?? "";
    let status: number;
    try {
      const response = await this.fetchImpl(`${baseUrl}/internal/v1/creatives?limit=1`, {
        method: "GET",
        headers: { "X-API-Key": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      });
      status = response.status;
    } catch {
      throw new PlatformUnavailableError("ads_management");
    }
    if (status === STATUS_UNAUTHORIZED || status === STATUS_FORBIDDEN) {
      throw new CredentialRejectedError("ads_management", `HTTP_${String(status)}`);
    }
    if (status < 200 || status >= 300) throw new PlatformUnavailableError("ads_management");
    return { storedSecret: { base_url: baseUrl, api_key: apiKey }, meta: { base_url: baseUrl }, accounts: [] };
  }
}
