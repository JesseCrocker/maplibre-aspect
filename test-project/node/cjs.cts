/* eslint-disable @typescript-eslint/no-require-imports -- checks require() consumers */
// A CommonJS consumer under moduleResolution node16 and nodenext, using `import = require()`: type checks against
// the package's "require" types, then runs in node against its CommonJS build.
import mlaspect = require("maplibre-aspect");

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`cjs.cts: ${message}`);
}

// these fail to compile if the package's types resolve to `any`
// @ts-expect-error minSlope is a number
const badOptions: mlaspect.AspectTileOptions = { minSlope: "steep" };

const source: mlaspect.AspectSource = new mlaspect.AspectSource({
  url: "https://example.com/{z}/{x}/{y}.png",
  maxzoom: 12,
  worker: false,
});
const options: mlaspect.AspectTileOptions = {
  colors: mlaspect.colorSchemes.fourDirections,
  minSlope: 2,
};
const url: string = source.aspectProtocolUrl(options);
// @ts-expect-error aspectProtocolUrl returns a string
const notANumber: number = source.aspectProtocolUrl();
const scheme: mlaspect.NormalizedColorScheme = mlaspect.normalizeColorScheme(
  mlaspect.colorSchemes.eightDirections,
);
const north: mlaspect.RGBA = mlaspect.colorForAspect(scheme, 0);

check(url.includes("://{z}/{x}/{y}?"), `unexpected aspect url ${url}`);
check(north.length === 4, `unexpected color ${north}`);
check(typeof notANumber === "string" && badOptions, "unreachable");
console.log("cjs.cts: ok");
