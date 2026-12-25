import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import * as prettier from "prettier";

import { emitRustIndex, emitRustModule, RUST_OUT_DIR, rustModuleName } from "./emit-rust.mts";
import { emitTsIndex, emitTsModule, TS_OUT_DIR } from "./emit-ts.mts";
import { loadModules } from "./model.mts";

export const SCHEMAS_DIR = "contracts/schemas";
const OUT_DIRS = [TS_OUT_DIR, RUST_OUT_DIR];
// Claude Code can leave this folder in any directory it works in.
const TOOL_DIR = ".claude";

export async function generate(root: string): Promise<Map<string, string>> {
  const modules = loadModules(path.join(root, SCHEMAS_DIR));
  const files = new Map<string, string>();
  const prettierConfig = (await prettier.resolveConfig(path.join(root, TS_OUT_DIR, "index.ts"))) ?? {};
  const formatTs = (source: string) => prettier.format(source, { ...prettierConfig, parser: "typescript" });
  for (const module of modules) {
    files.set(`${TS_OUT_DIR}/${module.id}.ts`, await formatTs(emitTsModule(module)));
    files.set(`${RUST_OUT_DIR}/${rustModuleName(module.id)}.rs`, emitRustModule(module));
  }
  files.set(`${TS_OUT_DIR}/index.ts`, await formatTs(emitTsIndex(modules)));
  const byRustName = [...modules].sort((a, b) => rustModuleName(a.id).localeCompare(rustModuleName(b.id)));
  files.set(`${RUST_OUT_DIR}/mod.rs`, emitRustIndex(byRustName));
  return files;
}

function existingOutputs(root: string): string[] {
  return OUT_DIRS.flatMap((dir) => {
    const abs = path.join(root, dir);
    if (!existsSync(abs)) return [];
    return readdirSync(abs)
      .filter((f) => f !== TOOL_DIR)
      .map((f) => `${dir}/${f}`);
  });
}

export function findDrift(root: string, files: ReadonlyMap<string, string>): string[] {
  const drift = new Set<string>();
  for (const [rel, content] of files) {
    const abs = path.join(root, rel);
    if (!existsSync(abs) || readFileSync(abs, "utf8") !== content) drift.add(rel);
  }
  for (const rel of existingOutputs(root)) if (!files.has(rel)) drift.add(rel);
  return [...drift].sort();
}

export function writeGenerated(root: string, files: ReadonlyMap<string, string>): string[] {
  const changed = findDrift(root, files);
  for (const rel of changed) {
    const abs = path.join(root, rel);
    const content = files.get(rel);
    if (content === undefined) {
      rmSync(abs);
      continue;
    }
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return changed;
}
