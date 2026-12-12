import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { i18n } from "../../i18n";

import { errorMessageKey } from "./errors";

const VIETNAMESE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "mocks" ? [] : sources(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });

describe("auth i18n", () => {
  it("keeps Vietnamese strings out of feature source files", () => {
    for (const file of sources(import.meta.dirname)) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(VIETNAMESE);
    }
  });

  it("has a translation for every mapped error code", () => {
    for (const code of [
      "INVALID_CREDENTIALS",
      "ACCOUNT_LOCKED",
      "TWO_FACTOR_REQUIRED",
      "INVALID_TOTP_CODE",
      "INVALID_RECOVERY_CODE",
      "STEP_UP_REQUIRED",
      "VALIDATION_FAILED",
      "UNKNOWN_ERROR",
      "NETWORK",
    ]) {
      expect(i18n.exists(`auth:errors.${code}`), code).toBe(true);
    }
    expect(errorMessageKey(new Error("x"))).toBe("errors.NETWORK");
  });
});
