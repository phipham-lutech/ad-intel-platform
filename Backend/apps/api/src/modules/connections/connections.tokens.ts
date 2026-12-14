import { SecretCipher } from "@adintel/platform-clients";

export const SECRET_CIPHER = Symbol("SECRET_CIPHER");
export const CONNECTIONS_CLOCK = Symbol("CONNECTIONS_CLOCK");

export type Clock = () => Date;

// null when CREDENTIAL_ENCRYPTION_KEY is not configured: reads still work, every credential write answers 503.
export type OptionalCipher = SecretCipher | null;

export function createCipher(keyBase64: string | undefined): OptionalCipher {
  return keyBase64 === undefined ? null : new SecretCipher(keyBase64);
}
