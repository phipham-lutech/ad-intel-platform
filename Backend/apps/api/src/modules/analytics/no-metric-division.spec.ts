import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import ts from "typescript";

const SRC = resolve(__dirname, "../..");
const FORBIDDEN_OPERATORS = new Set([ts.SyntaxKind.SlashToken, ts.SyntaxKind.SlashEqualsToken]);
const FORBIDDEN_METHODS = new Set(["div", "dividedBy", "dividedToIntegerBy", "divToInt", "divide"]);

// Time arithmetic that has nothing to do with a metric. A metric is never computed in apps/api (ADR 0001): numerator
// and denominator stay in data-core, so any other division here needs a reviewer to look at it first.
const ALLOWED_DIVISIONS = new Set(["modules/iam/two-factor/totp.ts", "observability/http-instrumentation.ts"]);

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "testing" ? [] : sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".spec.ts") && !path.endsWith(".e2e-spec.ts") ? [path] : [];
  });
}

export function divisionsIn(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    if (ts.isBinaryExpression(node) && FORBIDDEN_OPERATORS.has(node.operatorToken.kind)) {
      found.push(`${fileName}:${String(line)} ${node.getText()}`);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      FORBIDDEN_METHODS.has(node.expression.name.text)
    ) {
      found.push(`${fileName}:${String(line)} ${node.getText()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("apps/api never divides a metric", () => {
  it("detects the division operators and decimal division helpers it forbids", () => {
    expect(divisionsIn("a.ts", "const cpi = spend / installs;")).toHaveLength(1);
    expect(divisionsIn("a.ts", "let x = 1; x /= 2;")).toHaveLength(1);
    expect(divisionsIn("a.ts", "const r = spend.dividedBy(installs);")).toHaveLength(1);
    expect(divisionsIn("a.ts", "const r = a.div(b);")).toHaveLength(1);
    expect(divisionsIn("a.ts", 'const url = "http://x/y"; const re = /a\\/b/; // a / b')).toEqual([]);
  });

  it("finds no division in any production source file of apps/api", () => {
    const offenders = sourceFiles(SRC).flatMap((path) => {
      const name = relative(SRC, path).replaceAll("\\", "/");
      return ALLOWED_DIVISIONS.has(name) ? [] : divisionsIn(name, readFileSync(path, "utf8"));
    });
    expect(offenders).toEqual([]);
  });

  it("keeps the allow list limited to files that still divide", () => {
    for (const name of ALLOWED_DIVISIONS) {
      expect(divisionsIn(name, readFileSync(join(SRC, name), "utf8")).length).toBeGreaterThan(0);
    }
  });
});
