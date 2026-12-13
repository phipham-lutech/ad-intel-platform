import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export function parseEncryptionKey(raw: string | undefined): Buffer | null {
  if (raw === undefined) return null;
  const text = raw.trim();
  const decoded = /^[0-9a-fA-F]{64}$/.test(text) ? Buffer.from(text, "hex") : Buffer.from(text, "base64");
  return decoded.length === KEY_BYTES ? decoded : null;
}

// AES-256-GCM; the owner id is authenticated so a sealed secret cannot be moved to another user row.
export function sealSecret(key: Buffer, ownerId: string, plain: Buffer): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(ownerId));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [
    VERSION,
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}

export function openSecret(key: Buffer, ownerId: string, sealed: string): Buffer | null {
  const [version, nonceText, tagText, bodyText, ...rest] = sealed.split(".");
  if (version !== VERSION || rest.length > 0 || !nonceText || !tagText || !bodyText) return null;
  const nonce = Buffer.from(nonceText, "base64url");
  const tag = Buffer.from(tagText, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(Buffer.from(ownerId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(bodyText, "base64url")), decipher.final()]);
  } catch {
    return null;
  }
}
