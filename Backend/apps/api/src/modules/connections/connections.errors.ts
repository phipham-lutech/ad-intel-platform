import { HttpException, HttpStatus } from "@nestjs/common";

export const CONNECTION_CODES = {
  credentialInvalid: "CREDENTIAL_INVALID",
  platformUnavailable: "PLATFORM_UNAVAILABLE",
  credentialStoreUnavailable: "CREDENTIAL_STORE_UNAVAILABLE",
  credentialNotFound: "CREDENTIAL_NOT_FOUND",
  adAccountNotFound: "AD_ACCOUNT_NOT_FOUND",
  appNotFound: "APP_NOT_FOUND",
  appExists: "APP_EXISTS",
  campaignNotFound: "CAMPAIGN_NOT_FOUND",
  campaignMappedByPlatform: "CAMPAIGN_MAPPED_BY_PLATFORM",
  adjustTokenInUse: "ADJUST_TOKEN_IN_USE",
  adjustCredentialMissing: "ADJUST_CREDENTIAL_MISSING",
  llmKeyNotFound: "LLM_KEY_NOT_FOUND",
  llmKeyLabelTaken: "LLM_KEY_LABEL_TAKEN",
} as const;

export type ConnectionCode = (typeof CONNECTION_CODES)[keyof typeof CONNECTION_CODES];

export class ConnectionError extends HttpException {
  constructor(code: ConnectionCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

// The platform answered and said the credential is wrong; the code is ours or the platform's numeric code, never text.
export class CredentialRejectedError extends Error {
  constructor(
    readonly provider: string,
    readonly platformErrorCode: string,
  ) {
    super(`${provider} rejected the credential (${platformErrorCode})`);
    this.name = "CredentialRejectedError";
  }
}

// The platform could not give an answer (network, quota, 5xx): says nothing about the credential, so nothing is saved.
export class PlatformUnavailableError extends Error {
  // `platformErrorCode` is ours or the platform's numeric code (META_190, TIKTOK_40100), never platform text.
  constructor(
    readonly provider: string,
    readonly platformErrorCode?: string,
  ) {
    super(`${provider} did not answer`);
    this.name = "PlatformUnavailableError";
  }
}

export const connectionErrors = {
  credentialInvalid: (provider: string, platformErrorCode: string): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.credentialInvalid, HttpStatus.UNPROCESSABLE_ENTITY, {
      platform: provider,
      platform_error_code: platformErrorCode,
    }),
  platformUnavailable: (provider: string, platformErrorCode?: string): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.platformUnavailable, HttpStatus.BAD_GATEWAY, {
      platform: provider,
      ...(platformErrorCode === undefined ? {} : { platform_error_code: platformErrorCode }),
    }),
  credentialStoreUnavailable: (): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.credentialStoreUnavailable, HttpStatus.SERVICE_UNAVAILABLE),
  adjustCredentialMissing: (): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.adjustCredentialMissing, HttpStatus.CONFLICT),
  credentialNotFound: (): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.credentialNotFound, HttpStatus.NOT_FOUND),
  adAccountNotFound: (): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.adAccountNotFound, HttpStatus.NOT_FOUND),
  appNotFound: (): ConnectionError => new ConnectionError(CONNECTION_CODES.appNotFound, HttpStatus.NOT_FOUND),
  appExists: (): ConnectionError => new ConnectionError(CONNECTION_CODES.appExists, HttpStatus.CONFLICT),
  campaignNotFound: (): ConnectionError => new ConnectionError(CONNECTION_CODES.campaignNotFound, HttpStatus.NOT_FOUND),
  campaignMappedByPlatform: (): ConnectionError =>
    new ConnectionError(CONNECTION_CODES.campaignMappedByPlatform, HttpStatus.CONFLICT),
  llmKeyNotFound: (): ConnectionError => new ConnectionError(CONNECTION_CODES.llmKeyNotFound, HttpStatus.NOT_FOUND),
  llmKeyLabelTaken: (): ConnectionError => new ConnectionError(CONNECTION_CODES.llmKeyLabelTaken, HttpStatus.CONFLICT),
};
