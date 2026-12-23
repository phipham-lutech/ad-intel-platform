module.exports = {
  testEnvironment: "node",
  rootDir: ".",
  setupFiles: ["<rootDir>/../../jest.refuse-dev-database.cjs"],
  testRegex: "/(src|test)/.*\\.(spec|e2e-spec)\\.ts$",
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.json" }] },
  moduleNameMapper: { "^@adintel/contracts$": "<rootDir>/../contracts-ts/src/index.ts" },
};
