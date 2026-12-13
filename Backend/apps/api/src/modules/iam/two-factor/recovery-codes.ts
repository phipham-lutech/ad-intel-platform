import { createHash, randomInt } from "node:crypto";

export const RECOVERY_CODE_COUNT = 10;

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const GROUPS = 3;
const GROUP_LENGTH = 4;

function randomGroup(): string {
  let group = "";
  for (let index = 0; index < GROUP_LENGTH; index += 1) group += ALPHABET.charAt(randomInt(ALPHABET.length));
  return group;
}

export function generateRecoveryCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) {
    codes.add(Array.from({ length: GROUPS }, randomGroup).join("-"));
  }
  return [...codes];
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, "").toLowerCase();
}

// Codes carry about 59 random bits, so a plain SHA-256 is enough to keep them unreadable at rest.
export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest("hex");
}
