import {
  AdjustPlatformError,
  DomainError,
  GooglePlatformError,
  GraphApiError,
  TiktokPlatformError,
} from "@adintel/platform-clients";

import { CredentialRejectedError, PlatformUnavailableError } from "../connections.errors";

import type { CredentialDraft, Provider } from "../connections.schemas";

export type PlatformStatus = "active" | "inactive" | "unknown";

export interface DiscoveredAccount {
  readonly externalId: string;
  readonly name: string;
  readonly currency: string;
  readonly timezone: string;
  // What the platform says about the account; absent is the same as unknown (nothing was read).
  readonly status?: PlatformStatus;
  // The platform code behind an inactive status, for the admin to read.
  readonly statusReason?: string;
}

export interface StatusReading {
  readonly status?: PlatformStatus;
  readonly statusReason?: string;
}

// A platform status code is inactive only when it is on the platform's list of states that cannot deliver. A code not
// on either list, or none at all, reads as nothing (unknown): a state we have not seen must not stop an account from
// being pulled.
export function readStatus(
  prefix: string,
  code: string | number | null | undefined,
  states: { active: readonly (string | number)[]; inactive: readonly (string | number)[] },
): StatusReading {
  if (code === null || code === undefined || code === "") return {};
  if (states.active.includes(code)) return { status: "active" };
  if (states.inactive.includes(code)) return { status: "inactive", statusReason: `${prefix}_${String(code)}` };
  return {};
}

export interface ValidatedConnection {
  // What gets encrypted into secret_enc: the fields later jobs need, not necessarily what the admin typed.
  readonly storedSecret: Readonly<Record<string, string>>;
  // Non-secret hints saved next to the secret (never returned wholesale by the API).
  readonly meta: Readonly<Record<string, string>>;
  readonly accounts: readonly DiscoveredAccount[];
}

export interface PlatformConnector {
  validate(draft: CredentialDraft): Promise<ValidatedConnection>;
}

export const PLATFORM_CONNECTORS = Symbol("PLATFORM_CONNECTORS");

export type PlatformConnectors = Readonly<Record<Provider, PlatformConnector>>;

const CURRENCY = /^[A-Z]{3}$/;

export function nonBlank(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

export function usableAccount(account: DiscoveredAccount): boolean {
  return account.externalId !== "" && CURRENCY.test(account.currency) && account.timezone !== "";
}

// TikTok's numeric code is what tells an expired auth_code from an outage, so it travels with the reason.
function unavailableCodeOf(error: GooglePlatformError | TiktokPlatformError | AdjustPlatformError): string {
  return error instanceof TiktokPlatformError && error.tiktokCode !== undefined
    ? `TIKTOK_${String(error.tiktokCode)}`
    : error.reason;
}

// Turns a client error into one of our two outcomes. A client error that is not a DomainError is a bug and propagates.
export function translateClientFailure(provider: Provider, error: unknown): Error {
  if (error instanceof CredentialRejectedError || error instanceof PlatformUnavailableError) return error;
  if (error instanceof GraphApiError) {
    const rejected = error.kind === "AUTH" || error.kind === "PERMANENT";
    return rejected
      ? new CredentialRejectedError(provider, `META_${String(error.metaCode ?? error.httpStatus)}`)
      : new PlatformUnavailableError(provider, `META_${String(error.metaCode ?? error.httpStatus)}`);
  }
  if (
    error instanceof GooglePlatformError ||
    error instanceof TiktokPlatformError ||
    error instanceof AdjustPlatformError
  ) {
    return error.code === "UNPROCESSABLE"
      ? new CredentialRejectedError(provider, error.reason)
      : new PlatformUnavailableError(provider, unavailableCodeOf(error));
  }
  if (error instanceof DomainError) return new PlatformUnavailableError(provider);
  return error instanceof Error ? error : new Error(String(error));
}

export async function guarded<T>(provider: Provider, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw translateClientFailure(provider, error);
  }
}
