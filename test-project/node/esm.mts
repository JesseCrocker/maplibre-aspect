// An ES module consumer under moduleResolution node16 and nodenext: type checks against the package's "import"
// types, then runs in node against its ES module build.
import mlaspect, {
  type AspectSource,
  type AspectTileOptions,
  type NormalizedColorScheme,
  type RGBA,
} from "maplibre-aspect";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`esm.mts: ${message}`);
}

// these fail to compile if the package's types resolve to `any`
// @ts-expect-error minSlope is a number
const badOptions: AspectTileOptions = { minSlope: "steep" };
// AspectSource is only exported as a type, the class is on the default export
const namespace = await import("maplibre-aspect");
// @ts-expect-error AspectSource is not a value export
const namedExport: unknown = namespace.AspectSource;
check(namedExport === undefined, "AspectSource is a named export");

const source: AspectSource = new mlaspect.AspectSource({
  url: "https://example.com/{z}/{x}/{y}.png",
  maxzoom: 12,
  worker: false,
});
const options: AspectTileOptions = {
  colors: mlaspect.colorSchemes.fourDirections,
  minSlope: 2,
};
const url: string = source.aspectProtocolUrl(options);
// @ts-expect-error aspectProtocolUrl returns a string
const notANumber: number = source.aspectProtocolUrl();
const scheme: NormalizedColorScheme = mlaspect.normalizeColorScheme(
  mlaspect.colorSchemes.eightDirections,
);
const north: RGBA = mlaspect.colorForAspect(scheme, 0);

check(url.includes("://{z}/{x}/{y}?"), `unexpected aspect url ${url}`);
check(north.length === 4, `unexpected color ${north}`);
check(typeof notANumber === "string" && badOptions, "unreachable");
console.log("esm.mts: ok");
