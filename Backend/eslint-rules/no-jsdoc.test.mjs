import { RuleTester } from "eslint";
import { describe, it } from "node:test";

import rule from "./no-jsdoc.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: "module" } });

tester.run("no-jsdoc", rule, {
  valid: [
    { code: "// note\nconst a = 1;" },
    { code: "/* block */\nconst a = 1;" },
    { code: "/*\n * plain block\n */\nconst a = 1;" },
    { code: "/*! license */\nconst a = 1;" },
  ],
  invalid: [
    { code: "/** doc */\nconst a = 1;", errors: [{ messageId: "noJsdoc" }] },
    { code: "const a = 1; /** trailing */", errors: [{ messageId: "noJsdoc" }] },
    { code: "/**\n * multi\n * line\n */\nfunction f() {}", errors: [{ messageId: "noJsdoc" }] },
    { code: "/** a */\n/** b */\nconst a = 1;", errors: [{ messageId: "noJsdoc" }, { messageId: "noJsdoc" }] },
  ],
});
