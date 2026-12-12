import { pascal } from "./model.mts";
import { chunk, PATTERN_CHUNK, wrapComment } from "./text.mts";

import type { Decl, Field, Module, TypeRef } from "./model.mts";

export const RUST_OUT_DIR = "crates/contracts/src/generated";

const KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "const",
  "continue",
  "crate",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "gen",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
  "yield",
]);

export function rustModuleName(moduleId: string): string {
  return moduleId.replace(/[^a-z0-9]+/g, "_");
}

function fieldIdent(name: string): string {
  return KEYWORDS.has(name) ? `r#${name}` : name;
}

function variantIdent(value: string): string {
  const name = pascal(value);
  return /^[0-9]/.test(name) ? `V${name}` : name;
}

function rawString(value: string): string {
  let hashes = "";
  while (value.includes(`"${hashes}`)) hashes += "#";
  return `r${hashes}"${value}"${hashes}`;
}

function patternLiteral(pattern: string, indent: string): string[] {
  const chunks = chunk(pattern, PATTERN_CHUNK);
  if (chunks.length === 1) return [`${indent}${rawString(pattern)},`];
  return [`${indent}concat!(`, ...chunks.map((c) => `${indent}    ${rawString(c)},`), `${indent}),`];
}

function floatLiteral(value: number): string {
  const text = String(value);
  return /[.e]/.test(text) ? text : `${text}.0`;
}

function docs(description: string | null, indent: string): string[] {
  return description === null ? [] : wrapComment(description, `${indent}/// `).split("\n");
}

class RustModuleWriter {
  readonly runtime = new Set<string>();
  usesSerde = false;
  readonly module: Module;

  constructor(module: Module) {
    this.module = module;
  }

  type(type: TypeRef): string {
    switch (type.kind) {
      case "ref":
        return type.module === this.module.id ? type.name : `${rustModuleName(type.module)}::${type.name}`;
      case "string":
        this.runtime.add("Text");
        return `Text<${String(type.min)}, ${String(type.max)}>`;
      case "int":
        this.runtime.add("Int");
        return `Int<${String(type.min)}, ${String(type.max)}>`;
      case "constInt":
        this.runtime.add("Int");
        return `Int<${String(type.value)}, ${String(type.value)}>`;
      case "bool":
        return "bool";
      case "nullable":
        return `Option<${this.type(type.inner)}>`;
      case "array":
        this.runtime.add("List");
        return `List<${this.type(type.items)}, ${String(type.min)}, ${String(type.max)}>`;
    }
  }

  field(field: Field): string[] {
    const lines = docs(field.description, "    ");
    if (field.type.kind === "nullable") lines.push('    #[serde(deserialize_with = "Option::deserialize")]');
    lines.push(`    pub ${fieldIdent(field.name)}: ${this.type(field.type)},`);
    return lines;
  }

  decl(decl: Decl): string[] {
    const head = docs(decl.description, "");
    switch (decl.kind) {
      case "pattern": {
        const max = decl.max === null ? "None" : `Some(${String(decl.max)})`;
        const args = [
          `    ${decl.name},`,
          ...patternLiteral(decl.pattern, "    "),
          `    ${String(decl.min)},`,
          `    ${max}`,
        ];
        return ["crate::runtime::pattern_type! {", ...docs(decl.description, "    "), ...args, "}"];
      }
      case "number": {
        const args = `    ${decl.name}, ${floatLiteral(decl.min)}, ${floatLiteral(decl.max)}`;
        return ["crate::runtime::number_type! {", ...docs(decl.description, "    "), args, "}"];
      }
      case "union": {
        const variants = decl.variants.map((v) => `        ${JSON.stringify(v.value)} => ${v.name},`);
        const open = `    ${decl.name}, ${JSON.stringify(decl.tag)}, {`;
        return ["crate::runtime::tagged_union! {", ...docs(decl.description, "    "), open, ...variants, "    }", "}"];
      }
      case "enum": {
        this.usesSerde = true;
        const variants = decl.values.flatMap((v) => [
          `    #[serde(rename = ${JSON.stringify(v)})]`,
          `    ${variantIdent(v)},`,
        ]);
        return [
          ...head,
          "#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]",
          `pub enum ${decl.name} {`,
          ...variants,
          "}",
        ];
      }
      case "alias":
        return [...head, `pub type ${decl.name} = ${this.type(decl.target)};`];
      case "object": {
        this.usesSerde = true;
        return [
          ...head,
          "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]",
          "#[serde(deny_unknown_fields)]",
          `pub struct ${decl.name} {`,
          ...decl.fields.flatMap((f) => this.field(f)),
          "}",
        ];
      }
    }
  }

  render(): string {
    const blocks = this.module.decls.map((d) => this.decl(d).join("\n"));
    const header = [`// Generated by pnpm contracts:gen from contracts/schemas/${this.module.file}. Do not edit.`, ""];
    if (this.usesSerde) header.push("use serde::{Deserialize, Serialize};", "");
    const runtime = [...this.runtime].sort();
    if (runtime.length === 1) header.push(`use crate::runtime::${runtime.join("")};`, "");
    if (runtime.length > 1) header.push(`use crate::runtime::{${runtime.join(", ")}};`, "");
    if (this.module.imports.length > 0) {
      header.push(...this.module.imports.map((m) => `use super::${rustModuleName(m)};`), "");
    }
    return header.join("\n") + "\n" + blocks.join("\n\n") + "\n";
  }
}

export function emitRustModule(module: Module): string {
  return new RustModuleWriter(module).render();
}

export function emitRustIndex(modules: readonly Module[]): string {
  const lines = ["// Generated by pnpm contracts:gen. Do not edit.", ""];
  for (const m of modules) lines.push(`pub mod ${rustModuleName(m.id)};`);
  lines.push("", "crate::runtime::registry! {");
  for (const m of modules) {
    lines.push(`    ${JSON.stringify(m.id)} => ${rustModuleName(m.id)} {`);
    lines.push(...wrapComment(m.decls.map((d) => `${d.name},`).join(" "), "        ").split("\n"));
    lines.push("    },");
  }
  lines.push("}", "");
  return lines.join("\n");
}
