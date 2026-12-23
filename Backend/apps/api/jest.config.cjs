module.exports = {
  testEnvironment: "node",
  rootDir: ".",
  setupFiles: ["<rootDir>/../../jest.refuse-dev-database.cjs"],
  testRegex: "/(src|test)/.*\\.(spec|e2e-spec)\\.ts$",
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.json" }] },
  moduleNameMapper: {
    "^@adintel/shared$": "<rootDir>/../../packages/shared/src/index.ts",
    "^@adintel/platform-clients$": "<rootDir>/../../packages/platform-clients/src/index.ts",
    "^@adintel/contracts$": "<rootDir>/../../packages/contracts-ts/src/index.ts",
    "^@adintel/llm-gateway$": "<rootDir>/../../packages/llm-gateway/src/index.ts",
  },
};
