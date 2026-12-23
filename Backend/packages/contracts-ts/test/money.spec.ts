import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { commonV1 } from "../src";
import { schemasDir } from "./examples";

type Node = Record<string, unknown>;

interface PropertyHit {
  file: string;
  name: string;
  schema: Node;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectProperties(file: string, node: unknown, out: PropertyHit[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectProperties(file, item, out);
    return;
  }
  if (!isNode(node)) return;
  const properties = node.properties;
  if (isNode(properties)) {
    for (const [name, schema] of Object.entries(properties)) {
      if (isNode(schema)) out.push({ file, name, schema });
    }
  }
  for (const value of Object.values(node)) collectProperties(file, value, out);
}

function refsOf(schema: Node): string[] {
  const direct = typeof schema.$ref === "string" ? [schema.$ref] : [];
  const variants = Array.isArray(schema.anyOf) ? schema.anyOf.filter(isNode) : [];
  const items = isNode(schema.items) ? [schema.items] : [];
  return [...direct, ...variants.flatMap(refsOf), ...items.flatMap(refsOf)];
}

function usesNumberType(schema: Node): boolean {
  const t = schema.type;
  return t === "number" || (Array.isArray(t) && t.includes("number"));
}

function collectNumberNodes(location: string, node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => {
      collectNumberNodes(`${location}/${String(index)}`, item, out);
    });
    return;
  }
  if (!isNode(node)) return;
  if (usesNumberType(node)) out.push(location);
  for (const [key, value] of Object.entries(node)) collectNumberNodes(`${location}/${key}`, value, out);
}

const hits: PropertyHit[] = [];
const numberNodes: string[] = [];
const schemas = new Map<string, unknown>();
for (const file of readdirSync(schemasDir).filter((f) => f.endsWith(".schema.json"))) {
  const schema: unknown = JSON.parse(readFileSync(path.join(schemasDir, file), "utf8"));
  schemas.set(file, schema);
  collectProperties(file, schema, hits);
  collectNumberNodes(`${file}#`, schema, numberNodes);
}

// Score components (s_rev) and Gate flags (g2_spend) are not money even though their names mention it.
const moneyName = /(^|_)(usd|spend|rev|revenue|cost|amount)(_|$)/;
const notMoney = /^(s|g[0-9])_/;
const decimalRef = /#\/\$defs\/(Money|Decimal)$/;

function resolveRef(fromFile: string, ref: string): unknown {
  const [file = "", pointer = ""] = ref.split("#");
  let node: unknown = schemas.get(file === "" ? fromFile : file);
  for (const segment of pointer.split("/").filter(Boolean)) {
    node = isNode(node) ? node[segment] : undefined;
  }
  return node;
}

// A money figure that can still be Pending is a Measure: an object whose `value` is the decimal string (or null).
function wrapsDecimal(fromFile: string, ref: string): boolean {
  const target = resolveRef(fromFile, ref);
  const value = isNode(target) && isNode(target.properties) ? target.properties.value : undefined;
  return isNode(value) && refsOf(value).some((inner) => decimalRef.test(inner));
}

describe("money in contracts", () => {
  it("finds money properties to check", () => {
    expect(hits.filter((h) => moneyName.test(h.name)).length).toBeGreaterThan(10);
  });

  it("types every money property as a decimal string reference", () => {
    const offenders = hits
      .filter((h) => moneyName.test(h.name) && !notMoney.test(h.name))
      .filter((h) => !refsOf(h.schema).some((ref) => decimalRef.test(ref) || wrapsDecimal(h.file, ref)))
      .map((h) => `${h.file}:${h.name}`);
    expect(offenders).toEqual([]);
  });

  it("never uses JSON numbers except for model confidence", () => {
    expect(numberNodes).toEqual(["common.v1.schema.json#/$defs/Confidence"]);
  });

  it("keeps Zero and Pending apart", () => {
    const pendingMoney = commonV1.Money.nullable();
    expect(commonV1.Money.safeParse("0").success).toBe(true);
    expect(commonV1.Money.safeParse(0).success).toBe(false);
    expect(commonV1.Money.safeParse(null).success).toBe(false);
    expect(pendingMoney.parse(null)).toBeNull();
    expect(pendingMoney.parse("0")).toBe("0");
    expect(commonV1.Count.nullable().parse(0)).toBe(0);
    expect(commonV1.Count.nullable().parse(null)).toBeNull();
  });
});
