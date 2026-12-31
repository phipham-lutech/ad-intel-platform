export type AdAccountStatus = "active" | "inactive" | "unknown";

export interface StatusReading {
  // What the platform says about the account; absent is the same as unknown (nothing was read).
  readonly status?: AdAccountStatus;
  // The platform code behind an inactive status, for the admin to read.
  readonly statusReason?: string;
}

export interface ListedAdAccount extends StatusReading {
  readonly externalId: string;
  readonly name: string;
  readonly currency: string;
  readonly timezone: string;
}

export interface AdAccountListing {
  // The accounts whose details are complete enough to be stored.
  readonly accounts: readonly ListedAdAccount[];
  // Every account the platform named, those without usable details included: they are still on the credential.
  readonly listedIds: readonly string[];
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

export function nonBlank(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

const CURRENCY = /^[A-Z]{3}$/;

export function usableAccount(account: ListedAdAccount): boolean {
  return account.externalId !== "" && CURRENCY.test(account.currency) && account.timezone !== "";
}
