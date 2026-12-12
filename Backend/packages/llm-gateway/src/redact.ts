import type { LlmLogger } from "./types";

const PLACEHOLDER = "[redacted]";
const MIN_SECRET_LENGTH = 8;

// Lớp phòng thủ cuối: mọi dòng log đi qua đây, chuỗi trùng API key bị che.
export function redactingLogger(inner: LlmLogger, secrets: readonly string[]): LlmLogger {
  const active = secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH);
  const scrub = (message: string): string =>
    active.reduce((text, secret) => text.split(secret).join(PLACEHOLDER), message);
  return {
    info: (message) => {
      inner.info(scrub(message));
    },
    warn: (message) => {
      inner.warn(scrub(message));
    },
  };
}
