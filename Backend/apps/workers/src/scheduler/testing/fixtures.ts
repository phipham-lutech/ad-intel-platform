import type { TrackedAccount } from "../types";

export function account(platform: string, externalId: string, overrides: Partial<TrackedAccount> = {}): TrackedAccount {
  return {
    id: `00000000-0000-4000-8000-${externalId.padStart(12, "0").slice(-12)}`,
    platform,
    externalId,
    credentialId: "11111111-1111-4111-8111-111111111111",
    ...overrides,
  };
}
