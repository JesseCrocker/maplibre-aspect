// Checks the files of the packed package installed in node_modules: one bundled declaration file for each module
// format, no per-module or test declaration files, and the exports map pointing each condition at the right build.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const dist = new URL("node_modules/maplibre-aspect/dist/", import.meta.url);
const declarations = readdirSync(dist)
  .filter((file) => /\.d\.[cm]?ts$/.test(file))
  .sort();
assert.deepEqual(declarations, ["index.d.cts", "index.d.ts"]);

assert.equal(
  fileURLToPath(import.meta.resolve("maplibre-aspect")),
  fileURLToPath(new URL("index.mjs", dist)),
);
assert.equal(
  require.resolve("maplibre-aspect"),
  fileURLToPath(new URL("index.cjs", dist)),
);
console.log("check-package.mjs: ok");
