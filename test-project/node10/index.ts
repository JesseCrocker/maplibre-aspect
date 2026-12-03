// A CommonJS consumer under the legacy moduleResolution node10 without esModuleInterop: it gets the package's
// top-level "types" and its "main" CommonJS build, and TypeScript compiles the default import to
// `require("maplibre-aspect").default`.
import mlaspect, { type AspectTileOptions } from "maplibre-aspect";

// @ts-expect-error minSlope is a number
const badOptions: AspectTileOptions = { minSlope: "steep" };

const source = new mlaspect.AspectSource({
  url: "https://example.com/{z}/{x}/{y}.png",
  maxzoom: 12,
  worker: false,
});
const url: string = source.aspectProtocolUrl({
  colors: mlaspect.colorSchemes.eightDirections,
});
if (!url.includes("://{z}/{x}/{y}?") || !badOptions) {
  throw new Error(`node10: unexpected aspect url ${url}`);
}
console.log("node10: ok");
