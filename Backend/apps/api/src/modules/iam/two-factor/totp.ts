import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;
const SECRET_BYTES = 20;
const ISSUER = "Ads Analytics";
const ACCEPTED_DRIFT_STEPS = 1;

function alphabetChar(index: number): string {
  return ALPHABET.charAt(index);
}

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabetChar((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) output += alphabetChar((value << (5 - bits)) & 31);
  return output;
}

export function base32Decode(text: string): Buffer | null {
  const cleaned = text.replace(/[\s=]/g, "").toUpperCase();
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of cleaned) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): Buffer {
  return randomBytes(SECRET_BYTES);
}

function hotp(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 15;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

export function totpStep(timeMs: number): number {
  return Math.floor(timeMs / 1000 / STEP_SECONDS);
}

export function totpCode(secret: Buffer, timeMs: number): string {
  return hotp(secret, totpStep(timeMs));
}

// Returns the matched time step so callers can refuse to accept the same step twice, or null when nothing matches.
export function verifyTotp(secret: Buffer, code: string, timeMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStep(timeMs);
  const candidate = Buffer.from(code);
  let matched: number | null = null;
  for (let drift = -ACCEPTED_DRIFT_STEPS; drift <= ACCEPTED_DRIFT_STEPS; drift += 1) {
    const step = current + drift;
    if (step >= 0 && timingSafeEqual(Buffer.from(hotp(secret, step)), candidate)) matched = step;
  }
  return matched;
}

export function otpauthUrl(email: string, secret: Buffer): string {
  const label = `${encodeURIComponent(ISSUER)}:${encodeURIComponent(email)}`;
  const parts = [
    `secret=${base32Encode(secret)}`,
    `issuer=${encodeURIComponent(ISSUER)}`,
    "algorithm=SHA1",
    `digits=${String(DIGITS)}`,
    `period=${String(STEP_SECONDS)}`,
  ];
  const query = parts.join("&");
  return `otpauth://totp/${label}?${query}`;
}
