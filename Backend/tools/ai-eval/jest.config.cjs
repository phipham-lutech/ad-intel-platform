module.exports = {
  testEnvironment: "node",
  rootDir: ".",
  testRegex: "/(src|test)/.*\\.(spec|e2e-spec)\\.ts$",
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.json" }] },
  moduleNameMapper: {
    "^@adintel/contracts$": "<rootDir>/../../packages/contracts-ts/src/index.ts",
    "^@adintel/llm-gateway$": "<rootDir>/../../packages/llm-gateway/src/index.ts",
  },
};
