// A CommonJS consumer under moduleResolution node16 and nodenext, using a default import (with the esModuleInterop
// that node16 and nodenext imply): type checks against the package's "require" types, then runs in node against its
// CommonJS build.
import mlaspect, {
  type AspectSource,
  type AspectTileOptions,
} from "maplibre-aspect";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`cjs-default.cts: ${message}`);
}

// @ts-expect-error minSlope is a number
const badOptions: AspectTileOptions = { minSlope: "steep" };

const source: AspectSource = new mlaspect.AspectSource({
  url: "https://example.com/{z}/{x}/{y}.png",
  maxzoom: 12,
  worker: false,
});
const url: string = source.aspectProtocolUrl({
  colors: mlaspect.colorSchemes.hueWheel,
});

check(url.includes("://{z}/{x}/{y}?"), `unexpected aspect url ${url}`);
check(badOptions, "unreachable");
console.log("cjs-default.cts: ok");
