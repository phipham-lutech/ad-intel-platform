import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const backendDir = path.resolve(__dirname, "../../..");
export const schemasDir = path.join(backendDir, "contracts/schemas");
export const examplesDir = path.join(schemasDir, "examples");

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface PatchOp {
  op: "add" | "remove" | "replace";
  path: string;
  value?: Json;
}

export interface InvalidCase {
  base: string;
  patch: PatchOp[];
}

export interface ExampleSet {
  module: string;
  typeName: string;
  valid: Record<string, Json>;
  invalid: Record<string, InvalidCase>;
}

export function loadExampleSets(): ExampleSet[] {
  const sets: ExampleSet[] = [];
  for (const module of readdirSync(examplesDir).sort()) {
    for (const file of readdirSync(path.join(examplesDir, module)).sort()) {
      if (!file.endsWith(".examples.json")) continue;
      const raw = JSON.parse(readFileSync(path.join(examplesDir, module, file), "utf8")) as {
        valid: Record<string, Json>;
        invalid: Record<string, InvalidCase>;
      };
      sets.push({ module, typeName: file.replace(/\.examples\.json$/, ""), valid: raw.valid, invalid: raw.invalid });
    }
  }
  return sets;
}

function decodePointer(pointer: string): string[] {
  if (pointer === "") return [];
  return pointer
    .slice(1)
    .split("/")
    .map((token) => token.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function encodePointer(segments: readonly PropertyKey[]): string {
  return segments.map((s) => "/" + String(s).replace(/~/g, "~0").replace(/\//g, "~1")).join("");
}

export function applyPatch(base: Json, ops: readonly PatchOp[]): Json {
  let doc = structuredClone(base);
  for (const op of ops) {
    const tokens = decodePointer(op.path);
    const last = tokens.pop();
    if (last === undefined) {
      if (op.op === "remove") throw new Error("cannot remove the document root");
      doc = op.value ?? null;
      continue;
    }
    let parent: Json = doc;
    for (const token of tokens) {
      parent = Array.isArray(parent) ? (parent[Number(token)] ?? null) : child(parent, token);
    }
    if (Array.isArray(parent)) {
      const index = last === "-" ? parent.length : Number(last);
      if (op.op === "remove") parent.splice(index, 1);
      else if (op.op === "add") parent.splice(index, 0, op.value ?? null);
      else parent[index] = op.value ?? null;
    } else if (parent !== null && typeof parent === "object") {
      if (op.op === "remove") Reflect.deleteProperty(parent, last);
      else parent[last] = op.value ?? null;
    } else {
      throw new Error(`patch path ${op.path} does not point into a container`);
    }
  }
  return doc;
}

function child(parent: Json, token: string): Json {
  if (parent === null || typeof parent !== "object" || Array.isArray(parent)) {
    throw new Error(`cannot descend into ${JSON.stringify(parent)} with ${token}`);
  }
  return parent[token] ?? null;
}

// The root pointer would overlap every path, so an error at the root only counts when the patch replaced the root.
export function pointersOverlap(reported: string, patched: string): boolean {
  if (reported === "" || patched === "") return reported === patched;
  return reported === patched || reported.startsWith(patched + "/") || patched.startsWith(reported + "/");
}
