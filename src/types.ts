import type Actor from "./actor";
import type { Timer } from "./performance";
import type WorkerDispatch from "./worker-dispatch";

/** Scheme used to map pixel rgb values elevations. */
export type Encoding = "terrarium" | "mapbox";
export interface IsTransferrable {
  transferrables: Transferable[];
}
/** A decoded `raster-rgb` image. */
export interface DemTile {
  width: number;
  height: number;
  /** elevation values in row-major order */
  data: Float32Array;
}
export interface TransferrableDemTile extends DemTile, IsTransferrable {}

export interface FetchResponse {
  data: Blob;
  expires?: string;
  cacheControl?: string;
}

/**
 * An RGBA color with each channel an integer from 0 to 255 (alpha 255 = opaque), not premultiplied.
 *
 * Not a `ColorInput`: an array color input has alpha from 0 to 1, so pass `[r, g, b, a / 255]` instead.
 */
export type RGBA = [number, number, number, number];

/**
 * A color: any CSS color string (`"#f80"`, `"#ff8800cc"`, `"rgb(255 136 0 / 50%)"`, `"hsl(30, 100%, 50%)"`,
 * `"orange"`, `"transparent"`...), or an array of `[r, g, b]` / `[r, g, b, a]` with `r`, `g`, `b` from 0 to 255
 * and `a` from 0 to 1 like CSS `rgba()`.
 */
export type ColorInput =
  string | [number, number, number] | [number, number, number, number];

/**
 * A range of aspect angles that is drawn with one color.
 *
 * Angles are compass degrees clockwise from north of the direction a slope faces (the downhill direction):
 * 0 = north-facing, 90 = east-facing, 180 = south-facing, 270 = west-facing.
 */
export interface AspectRange {
  /** Start of the range, inclusive, from 0 to 360. */
  min: number;
  /**
   * End of the range, exclusive, from 0 to 360. When `max` is less than `min`, the range wraps through north,
   * so `{min: 337.5, max: 22.5}` covers 337.5-360 and 0-22.5.
   */
  max: number;
  color: ColorInput;
}

/** Colors slopes by which of a list of aspect ranges they fall in. Aspects in no range are transparent. */
export interface DiscreteColorScheme {
  type: "discrete";
  /** Where ranges overlap, the first one in the list wins. */
  ranges: AspectRange[];
}

/**
 * Colors slopes with a color ramp interpolated between `[aspect, color]` stops.
 *
 * Stops are sorted by aspect. They may go below 0 or above 360 to span north, for example
 * `[[270, "blue"], [450, "red"]]` interpolates from west through north to east, but must span at most 360 degrees.
 * Aspects outside of the stops use the color of the stop that is the closest around the circle. Two stops at
 * the same aspect make a hard edge.
 */
export interface RampStopsColorScheme {
  type: "ramp";
  stops: [number, ColorInput][];
}

/**
 * Colors slopes with a color ramp of evenly spaced `colors` interpolated across `range`.
 *
 * For a seamless color wheel across the whole circle, repeat the first color at the end.
 */
export interface RampColorsColorScheme {
  type: "ramp";
  /** At least 2 colors, evenly spaced from `range[0]` to `range[1]`. */
  colors: ColorInput[];
  /**
   * The aspect range to spread `colors` across, default `[0, 360]`. When the start is greater than the end, the
   * range wraps through north, so `[270, 90]` goes from west through north to east.
   */
  range?: [number, number];
}

export type AspectColorScheme =
  DiscreteColorScheme | RampStopsColorScheme | RampColorsColorScheme;

/** A `DiscreteColorScheme` after validation, with parsed colors. */
export interface NormalizedDiscreteColorScheme {
  type: "discrete";
  ranges: { min: number; max: number; color: RGBA }[];
}

/** A ramp color scheme after validation: stops sorted by value, spanning at most 360 degrees, with parsed colors. */
export interface NormalizedRampColorScheme {
  type: "ramp";
  stops: { value: number; color: RGBA }[];
}

export type NormalizedColorScheme =
  NormalizedDiscreteColorScheme | NormalizedRampColorScheme;

/** Parameters to use when rendering an aspect raster tile from raw elevation data */
export interface AspectTileOptions {
  /** How to color each aspect, default `colorSchemes.eightDirections` */
  colors?: AspectColorScheme;
  /** Color for slopes gentler than `minSlope`, where aspect is not meaningful. Default `"transparent"`. */
  flatColor?: ColorInput;
  /**
   * Slopes gentler than this many degrees are considered flat and drawn with `flatColor`. Default 1.
   * Set to 0 to only treat perfectly flat ground as flat.
   */
  minSlope?: number;
}

/** `AspectTileOptions` after validation, with defaults applied and parsed colors. This is encoded into tile URLs. */
export interface NormalizedAspectTileOptions {
  colors: NormalizedColorScheme;
  flatColor: RGBA;
  minSlope: number;
}

/** Image format a rendered aspect tile is returned in. */
export type AspectTileFormat = "bitmap" | "png";

/** Raw RGBA pixels of a rendered aspect tile, in row-major order, not premultiplied. */
export interface AspectPixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
export interface TransferrableAspectPixels
  extends AspectPixels, IsTransferrable {}

/** A rendered aspect raster tile, ready to hand to maplibre. */
export interface AspectTile {
  width: number;
  height: number;
  /** An `ImageBitmap`, or the bytes of a PNG image */
  data: ImageBitmap | ArrayBuffer;
}
export interface TransferrableAspectTile extends AspectTile, IsTransferrable {}

export type TimingCategory = "main" | "worker" | "fetch" | "decode" | "render";

/** Performance profile for a tile request */
export interface Timing {
  /** The "virtual" tile url using the protocol ID registered with maplibre */
  url: string;
  /** Timing origin that all marks are relative to. */
  origin: number;
  /** Overall duration of the request */
  duration: number;
  /** Time spent fetching all resources, or `undefined` if they were cached */
  fetch?: number;
  /** Time spent decoding all raster-rgb images, or `undefined` if it was cached */
  decode?: number;
  /** Time spent computing aspect and rendering the raster tile, or `undefined` if it was cached */
  process?: number;
  wait: number;
  /** Number of tiles used for generation, even if they were cached */
  tilesUsed: number;
  /** Map from category (fetch, main, render) to list of start/end timestamps */
  marks: {
    [key in TimingCategory]?: number[][];
  };
  /** Detailed timing for all resources actually fetched (not cached) to generate this tile */
  resources: PerformanceResourceTiming[];
  /** If the tile failed with an error */
  error?: boolean;
}

/**
 * Holds cached tile state, and exposes `fetchAspectTile` which fetches the necessary
 * DEM tiles and returns a rendered aspect raster tile.
 */
export interface DemManager {
  loaded: Promise<any>;
  fetchTile(
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse>;
  fetchAndParseTile(
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<DemTile>;
  fetchSharedDemTile(
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse>;
  fetchAspectPixels(
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<AspectPixels>;
  fetchAspectTile(
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    format: AspectTileFormat,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<AspectTile>;
  /** Releases the tiles this manager cached. A later request starts caching again. */
  dispose(): void;
}

export type GetTileFunction = (
  url: string,
  abortController: AbortController,
) => Promise<FetchResponse>;

export type DecodeImageFunction = (
  blob: Blob,
  encoding: Encoding,
  abortController: AbortController,
) => Promise<DemTile>;

export type DemManagerRequiredInitializationParameters = {
  demUrlPattern: string;
  cacheSize: number;
  encoding: Encoding;
  maxzoom: number;
  minzoom?: number;
  sparse?: boolean;
  timeoutMs: number;
};

export type DemManagerInitizlizationParameters =
  DemManagerRequiredInitializationParameters & {
    decodeImage?: DecodeImageFunction;
    getTile?: GetTileFunction;
    actor?: Actor<WorkerDispatch>;
  };

export type InitMessage = DemManagerRequiredInitializationParameters & {
  managerId: number;
};
