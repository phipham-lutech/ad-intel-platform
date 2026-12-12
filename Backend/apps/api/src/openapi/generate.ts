import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { format, resolveConfig } from "prettier";
import { stringify } from "yaml";

export const OPENAPI_PATH = resolve(__dirname, "../../../../contracts/openapi.yaml");
export const OPENAPI_HEADER =
  "# Generated from apps/api by `pnpm openapi:gen`. Do not edit by hand; regenerate after rebase.\n";

export type SyncMode = "write" | "check";

export interface SyncResult {
  ok: boolean;
  changed: boolean;
  message?: string;
}

export async function renderOpenApiYaml(document: object): Promise<string> {
  const body = stringify(document, { lineWidth: 0, aliasDuplicateObjects: false });
  const options = (await resolveConfig(OPENAPI_PATH)) ?? {};
  return format(`${OPENAPI_HEADER}${body}`, { ...options, parser: "yaml" });
}

export function syncOpenApiFile(mode: SyncMode, path: string, content: string): SyncResult {
  const current = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  if (current === content) return { ok: true, changed: false };
  if (mode === "check") {
    const reason = current === undefined ? "is missing" : "is out of date with the api code";
    return { ok: false, changed: true, message: `${path} ${reason}; run pnpm openapi:gen and commit it` };
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return { ok: true, changed: true };
}
