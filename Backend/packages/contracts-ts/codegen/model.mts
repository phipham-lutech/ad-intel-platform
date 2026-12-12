import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Intermediate representation shared by the TS and Rust emitters. The loader accepts a deliberately small JSON
// Schema subset so that Ajv, Zod and serde agree on every document: anything outside it is rejected loudly.

export type TypeRef =
  | { kind: "ref"; module: string; name: string }
  | { kind: "string"; min: number; max: number }
  | { kind: "int"; min: number; max: number }
  | { kind: "bool" }
  | { kind: "constInt"; value: number }
  | { kind: "nullable"; inner: TypeRef }
  | { kind: "array"; items: TypeRef; min: number; max: number };

export type RefType = Extract<TypeRef, { kind: "ref" }>;

export interface Field {
  name: string;
  type: TypeRef;
  description: string | null;
}

interface DeclBase {
  name: string;
  description: string | null;
}

export type Decl =
  | (DeclBase & { kind: "object"; fields: Field[] })
  | (DeclBase & { kind: "pattern"; pattern: string; min: number; max: number | null })
  | (DeclBase & { kind: "number"; min: number; max: number })
  | (DeclBase & { kind: "enum"; values: string[]; isConst: boolean })
  | (DeclBase & { kind: "alias"; target: TypeRef })
  | (DeclBase & { kind: "union"; tag: string; variants: { value: string; name: string }[] });

export interface Module {
  id: string;
  file: string;
  title: string | null;
  decls: Decl[];
  imports: string[];
}

type Node = Record<string, unknown>;

const SCHEMA_SUFFIX = ".schema.json";
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UNPORTABLE_REGEX = /\\[dDwWsSbB1-9]|\(\?[=!<]/;
const ROOT_ONLY = new Set(["$defs", "$schema", "$id", "title"]);
const ANNOTATIONS = new Set(["description", "$schema", "$id", "title", "$defs"]);
const ALLOWED: Record<string, Set<string>> = {
  object: new Set(["type", "properties", "required", "additionalProperties"]),
  string: new Set(["type", "pattern", "minLength", "maxLength", "enum"]),
  integer: new Set(["type", "minimum", "maximum"]),
  number: new Set(["type", "minimum", "maximum"]),
  boolean: new Set(["type"]),
  array: new Set(["type", "items", "minItems", "maxItems"]),
};

export class SchemaError extends Error {}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function pascal(value: string): string {
  return value
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join("");
}

export function moduleIdOf(file: string): string {
  return file.slice(0, -SCHEMA_SUFFIX.length);
}

class ModuleBuilder {
  readonly decls = new Map<string, Decl>();
  readonly imports = new Set<string>();
  readonly id: string;
  readonly file: string;

  constructor(id: string, file: string) {
    this.id = id;
    this.file = file;
  }

  fail(where: string, message: string): never {
    throw new SchemaError(`${this.file}#${where}: ${message}`);
  }

  add(decl: Decl, where: string): void {
    if (this.decls.has(decl.name)) this.fail(where, `type name ${decl.name} is declared twice`);
    this.decls.set(decl.name, decl);
  }

  checkKeywords(node: Node, allowed: Set<string>, where: string): void {
    for (const key of Object.keys(node)) {
      if (!allowed.has(key) && !ANNOTATIONS.has(key)) this.fail(where, `unsupported keyword "${key}"`);
    }
  }

  description(node: Node): string | null {
    return typeof node.description === "string" ? node.description : null;
  }

  integer(node: Node, key: string, where: string): number | null {
    const value = node[key];
    if (value === undefined) return null;
    if (typeof value !== "number" || !Number.isSafeInteger(value)) this.fail(where, `${key} must be a safe integer`);
    return value;
  }

  bound(node: Node, key: string, where: string): number {
    const value = node[key];
    if (typeof value !== "number" || !Number.isFinite(value)) this.fail(where, `${key} is required here`);
    return value;
  }

  refOf(node: Node, where: string): RefType {
    for (const key of Object.keys(node)) {
      if (key !== "$ref" && key !== "description") this.fail(where, `"${key}" next to $ref is not supported`);
    }
    const ref = node.$ref;
    if (typeof ref !== "string") this.fail(where, "$ref must be a string");
    const match = /^([a-z0-9.-]+\.schema\.json)?(?:#\/\$defs\/([A-Za-z][A-Za-z0-9]*))?$/.exec(ref);
    if (!match || (match[1] === undefined && match[2] === undefined)) this.fail(where, `unsupported $ref ${ref}`);
    const module = match[1] === undefined ? this.id : moduleIdOf(match[1]);
    if (module !== this.id) this.imports.add(module);
    return { kind: "ref", module, name: match[2] ?? "" };
  }

  nullableInner(node: Node, where: string): Node | null {
    const variants = node.anyOf;
    if (variants !== undefined) {
      const extra = Object.keys(node).filter((k) => k !== "anyOf" && k !== "description");
      if (extra.length > 0) this.fail(where, `"${extra.join(", ")}" next to anyOf is not supported`);
      if (!Array.isArray(variants) || variants.length !== 2) this.fail(where, "anyOf must be [schema, {type: null}]");
      const [first, second] = variants as unknown[];
      if (!isNode(first) || !isNode(second) || second.type !== "null" || Object.keys(second).length !== 1) {
        this.fail(where, "anyOf must be [schema, {type: null}]");
      }
      return first;
    }
    const type = node.type;
    if (Array.isArray(type)) {
      if (type.length !== 2 || type[1] !== "null" || typeof type[0] !== "string") {
        this.fail(where, 'type arrays must be [type, "null"]');
      }
      return { ...node, type: type[0] };
    }
    return null;
  }

  typeOf(node: Node, where: string, hoistName: string): TypeRef {
    const inner = this.nullableInner(node, where);
    if (inner) return { kind: "nullable", inner: this.typeOf(inner, `${where}/anyOf/0`, hoistName) };
    if (node.$ref !== undefined) return this.refOf(node, where);
    if (node.const !== undefined) return this.constOf(node, where, hoistName);
    if (Array.isArray(node.enum)) return this.hoist(this.enumDecl(node, where, hoistName), where);
    switch (node.type) {
      case "string": {
        this.checkKeywords(node, ALLOWED.string ?? new Set(), where);
        if (node.pattern !== undefined) this.fail(where, "patterns are only allowed on named $defs");
        const max = this.integer(node, "maxLength", where);
        if (max === null) this.fail(where, "inline strings need maxLength");
        return { kind: "string", min: this.integer(node, "minLength", where) ?? 0, max };
      }
      case "integer": {
        this.checkKeywords(node, ALLOWED.integer ?? new Set(), where);
        const min = this.integer(node, "minimum", where);
        const max = this.integer(node, "maximum", where);
        if (min === null || max === null) this.fail(where, "integers need minimum and maximum");
        if (Math.abs(min) > MAX_SAFE || Math.abs(max) > MAX_SAFE) this.fail(where, "integer bounds exceed 2^53-1");
        return { kind: "int", min, max };
      }
      case "boolean":
        this.checkKeywords(node, ALLOWED.boolean ?? new Set(), where);
        return { kind: "bool" };
      case "array": {
        this.checkKeywords(node, ALLOWED.array ?? new Set(), where);
        if (!isNode(node.items)) this.fail(where, "arrays need an items schema");
        const items = this.typeOf(node.items, `${where}/items`, hoistName);
        const max = this.integer(node, "maxItems", where);
        if (max === null) this.fail(where, "arrays need maxItems");
        return { kind: "array", items, min: this.integer(node, "minItems", where) ?? 0, max };
      }
      case "number":
        return this.fail(where, "numbers are only allowed on named $defs");
      case "object":
        return this.fail(where, "objects are only allowed as named $defs or the root");
      default:
        return this.fail(where, `unsupported type ${JSON.stringify(node.type)}`);
    }
  }

  hoist(decl: Decl, where: string): TypeRef {
    this.add(decl, where);
    return { kind: "ref", module: this.id, name: decl.name };
  }

  constOf(node: Node, where: string, hoistName: string): TypeRef {
    const extra = Object.keys(node).filter((k) => k !== "const" && k !== "description");
    if (extra.length > 0) this.fail(where, `"${extra.join(", ")}" next to const is not supported`);
    const value = node.const;
    if (typeof value === "number" && Number.isSafeInteger(value)) return { kind: "constInt", value };
    if (typeof value === "string") {
      return this.hoist({ kind: "enum", name: hoistName, description: null, values: [value], isConst: true }, where);
    }
    return this.fail(where, "const must be a string or a safe integer");
  }

  enumDecl(node: Node, where: string, name: string): Decl {
    this.checkKeywords(node, ALLOWED.string ?? new Set(), where);
    const values = node.enum;
    if (node.type !== "string" || !Array.isArray(values) || values.length === 0) {
      this.fail(where, "enums must be non-empty string enums");
    }
    if (!values.every((v): v is string => typeof v === "string")) this.fail(where, "enum values must be strings");
    if (new Set(values.map(pascal)).size !== values.length) this.fail(where, "enum values collide after PascalCase");
    return { kind: "enum", name, description: this.description(node), values, isConst: false };
  }

  objectDecl(node: Node, where: string, name: string): Decl {
    this.checkKeywords(node, ALLOWED.object ?? new Set(), where);
    if (node.additionalProperties !== false) this.fail(where, "objects must set additionalProperties: false");
    const properties = node.properties;
    if (!isNode(properties)) this.fail(where, "objects need properties");
    const required = Array.isArray(node.required) ? node.required : [];
    const fields: Field[] = [];
    for (const [key, schema] of Object.entries(properties)) {
      if (!/^[a-z][a-z0-9_]*$/.test(key)) this.fail(where, `property "${key}" must be snake_case`);
      if (!required.includes(key)) {
        this.fail(`${where}/properties/${key}`, `property "${key}" of ${name} must be required (use null instead)`);
      }
      if (!isNode(schema)) this.fail(`${where}/properties/${key}`, "property schema must be an object");
      const type = this.typeOf(schema, `${where}/properties/${key}`, name + pascal(key));
      fields.push({ name: key, type, description: this.description(schema) });
    }
    for (const key of required) {
      if (typeof key !== "string" || !(key in properties)) this.fail(where, `required lists unknown ${String(key)}`);
    }
    return { kind: "object", name, description: this.description(node), fields };
  }

  unionDecl(node: Node, where: string, name: string, defs: Node): Decl {
    const variants = node.oneOf;
    if (!Array.isArray(variants) || variants.length === 0) this.fail(where, "oneOf must list $refs");
    const out: { value: string; name: string }[] = [];
    for (const variant of variants as unknown[]) {
      if (!isNode(variant)) this.fail(where, "oneOf entries must be $refs");
      const ref = this.refOf(variant, `${where}/oneOf`);
      const target = defs[ref.name];
      const tag = isNode(target) && isNode(target.properties) ? target.properties.type : undefined;
      if (ref.module !== this.id || !isNode(tag) || typeof tag.const !== "string") {
        this.fail(where, "oneOf entries must be local objects with a string const property type");
      }
      out.push({ value: tag.const, name: ref.name });
    }
    if (new Set(out.map((v) => v.value)).size !== out.length) this.fail(where, "oneOf type tags must be unique");
    return { kind: "union", name, description: this.description(node), tag: "type", variants: out };
  }

  namedDecl(node: Node, where: string, name: string, defs: Node): void {
    if (node.oneOf !== undefined) {
      this.add(this.unionDecl(node, where, name, defs), where);
      return;
    }
    if (node.type === "object") {
      this.add(this.objectDecl(node, where, name), where);
      return;
    }
    if (Array.isArray(node.enum)) {
      this.add(this.enumDecl(node, where, name), where);
      return;
    }
    const description = this.description(node);
    if (node.type === "string" && node.pattern !== undefined) {
      this.checkKeywords(node, ALLOWED.string ?? new Set(), where);
      if (typeof node.pattern !== "string" || !node.pattern.startsWith("^") || !node.pattern.endsWith("$")) {
        this.fail(where, "patterns must be anchored with ^ and $");
      }
      if (UNPORTABLE_REGEX.test(node.pattern)) {
        this.fail(where, "patterns may not use \\d \\w \\s \\b, lookaround or backreferences (JS and Rust differ)");
      }
      const min = this.integer(node, "minLength", where) ?? 0;
      const max = this.integer(node, "maxLength", where);
      this.add({ kind: "pattern", name, description, pattern: node.pattern, min, max }, where);
      return;
    }
    if (node.type === "number") {
      this.checkKeywords(node, ALLOWED.number ?? new Set(), where);
      const min = this.bound(node, "minimum", where);
      this.add({ kind: "number", name, description, min, max: this.bound(node, "maximum", where) }, where);
      return;
    }
    const target = this.typeOf(node, where, name);
    if (target.kind === "ref" && target.module === this.id && target.name === name) return;
    if (target.kind === "nullable") this.fail(where, "named types cannot be nullable; use null at the use site");
    this.add({ kind: "alias", name, description, target }, where);
  }
}

function orderDecls(builder: ModuleBuilder): Decl[] {
  const ordered: Decl[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (decl: Decl): void => {
    const seen = state.get(decl.name);
    if (seen === "done") return;
    if (seen === "visiting") builder.fail("", `type ${decl.name} is recursive`);
    state.set(decl.name, "visiting");
    for (const dep of localDeps(decl, builder.id)) {
      const target = builder.decls.get(dep);
      if (!target) builder.fail("", `${decl.name} references unknown type ${dep}`);
      visit(target);
    }
    state.set(decl.name, "done");
    ordered.push(decl);
  };
  for (const decl of builder.decls.values()) visit(decl);
  return ordered;
}

function refsIn(type: TypeRef): RefType[] {
  switch (type.kind) {
    case "ref":
      return [type];
    case "nullable":
      return refsIn(type.inner);
    case "array":
      return refsIn(type.items);
    default:
      return [];
  }
}

function typeRefsOf(decl: Decl): RefType[] {
  if (decl.kind === "object") return decl.fields.flatMap((f) => refsIn(f.type));
  if (decl.kind === "alias") return refsIn(decl.target);
  return [];
}

function localDeps(decl: Decl, module: string): string[] {
  const refs =
    decl.kind === "object"
      ? decl.fields.flatMap((f) => refsIn(f.type))
      : decl.kind === "alias"
        ? refsIn(decl.target)
        : decl.kind === "union"
          ? decl.variants.map((v) => ({ module, name: v.name }))
          : [];
  return refs.filter((r) => r.module === module).map((r) => r.name);
}

export function loadModules(schemasDir: string): Module[] {
  const files = readdirSync(schemasDir)
    .filter((f) => f.endsWith(SCHEMA_SUFFIX))
    .sort();
  const modules = files.map((file) => {
    const builder: ModuleBuilder = new ModuleBuilder(moduleIdOf(file), file);
    const raw: unknown = JSON.parse(readFileSync(path.join(schemasDir, file), "utf8"));
    if (!isNode(raw)) builder.fail("", "schema must be an object");
    const expectedId = `https://contracts.adintel.internal/schemas/${file}`;
    if (raw.$id !== expectedId) builder.fail("", `$id must be ${expectedId}`);
    if (!/^[a-z][a-z0-9-]*\.v[0-9]+$/.test(builder.id)) builder.fail("", "file must be named <name>.v<N>.schema.json");
    const defs = isNode(raw.$defs) ? raw.$defs : {};
    for (const [name, def] of Object.entries(defs)) {
      if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) builder.fail(`/$defs/${name}`, "$defs names must be PascalCase");
      if (!isNode(def)) builder.fail(`/$defs/${name}`, "definition must be an object");
      builder.namedDecl(def, `/$defs/${name}`, name, defs);
    }
    const title = typeof raw.title === "string" ? raw.title : null;
    if (title !== null) {
      const body = Object.fromEntries(Object.entries(raw).filter(([key]) => !ROOT_ONLY.has(key)));
      builder.namedDecl(body, "", title, defs);
    } else if (raw.type !== undefined || raw.oneOf !== undefined || raw.properties !== undefined) {
      builder.fail("", "a schema with a root type needs a title");
    }
    return { id: builder.id, file, title, decls: orderDecls(builder), imports: [...builder.imports].sort() };
  });
  const byId = new Map(modules.map((m) => [m.id, m]));
  for (const module of modules) {
    for (const decl of module.decls) {
      const refs = typeRefsOf(decl);
      for (const ref of refs) {
        const target = byId.get(ref.module);
        const name = ref.name === "" ? target?.title : ref.name;
        if (!target?.decls.some((d) => d.name === name)) {
          throw new SchemaError(`${module.file}: ${decl.name} references missing ${ref.module}#${ref.name}`);
        }
        if (ref.name === "") ref.name = name ?? "";
      }
    }
  }
  return modules;
}
