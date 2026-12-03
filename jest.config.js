/** @type {import('ts-jest').JestConfigWithTsJest} */
export default {
  transform: {
    // use typescript to convert from esm to cjs
    "[.](m|c)?(ts|js)(x)?$": "ts-jest",
  },
  testEnvironment: "node",
  setupFiles: ["<rootDir>/src/setup-jest.ts"],
  testMatch: ["<rootDir>/src/**/*.test.{ts,js}"],
  moduleNameMapper: {
    // maplibre-contour's package exports resolve to its ES module build first, use the CommonJS build in tests
    "^maplibre-contour$":
      "<rootDir>/node_modules/maplibre-contour/dist/index.cjs",
  },
};
