import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { DomainError } from "../errors";

const ALGORITHM = "aes-256-gcm";
const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const VERSION = "v1";

// Không đọc được bản mã: sai định dạng, khoá đã đổi hoặc dữ liệu bị sửa. GCM không phân biệt hai lý do sau, nên
// gộp một lỗi để service bắt. Thông điệp cố định, không kèm khoá hay dữ liệu.
export class SecretUnreadableError extends DomainError {
  readonly code = "SECRET_UNREADABLE";

  constructor() {
    super("Không đọc được bí mật đã lưu");
  }
}

// Mã hoá bí mật at-rest bằng AES-256-GCM, dạng lưu `v1:<iv>:<tag>:<ct>` (base64). Cùng thuật toán với `TokenCipher`
// của Meta nhưng là class thuần nhận khoá qua constructor, để `shared/` không phụ thuộc `ConfigService`.
export class SecretCipher {
  private readonly key: Buffer;

  constructor(keyBase64: string) {
    const key = Buffer.from(keyBase64, "base64");
    if (key.length !== KEY_LEN) throw new Error(`Khoá mã hoá phải là base64 của đúng ${String(KEY_LEN)} byte`);
    this.key = key;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
  }

  decrypt(stored: string): string {
    const parts = stored.split(":");
    const [version, ivRaw, tagRaw, ciphertextRaw] = parts;
    if (parts.length !== 4 || version !== VERSION) throw new SecretUnreadableError();
    if (ivRaw === undefined || tagRaw === undefined || ciphertextRaw === undefined) throw new SecretUnreadableError();

    const iv = Buffer.from(ivRaw, "base64");
    const tag = Buffer.from(tagRaw, "base64");
    if (iv.length !== IV_LEN || tag.length !== TAG_LEN) throw new SecretUnreadableError();

    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(Buffer.from(ciphertextRaw, "base64")), decipher.final()]).toString("utf8");
    } catch {
      throw new SecretUnreadableError();
    }
  }
}
