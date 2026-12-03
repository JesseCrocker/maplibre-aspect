/* eslint-disable @typescript-eslint/no-require-imports -- checks require() consumers */
// Runs the packed package's CommonJS build with a plain require(), the way an untyped CommonJS consumer would.
const assert = require("node:assert/strict");
const mlaspect = require("maplibre-aspect");

assert.match(require.resolve("maplibre-aspect"), /dist[\\/]index\.cjs$/);
assert.equal(typeof mlaspect.AspectSource, "function");
assert.equal(mlaspect.colorSchemes.eightDirections.type, "discrete");
// code compiled against the ES module types reads `.default`, see node10/index.ts
assert.equal(mlaspect.default, mlaspect);
const source = new mlaspect.AspectSource({
  url: "https://example.com/{z}/{x}/{y}.png",
  maxzoom: 12,
  worker: false,
});
assert.match(source.aspectProtocolUrl(), /:\/\/\{z\}\/\{x\}\/\{y\}\?/);
console.log("require.cjs: ok");
