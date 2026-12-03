import { colorToHex, hexToColor, parseColor } from "./color";
import { DEFAULT_COLOR_SCHEME, normalizeColorScheme } from "./color-scheme";
import type {
  AspectColorScheme,
  AspectTileOptions,
  NormalizedAspectTileOptions,
} from "./types";

/** Default `minSlope`, in degrees. */
export const DEFAULT_MIN_SLOPE = 1;

const OPTION_KEYS = ["colors", "flatColor", "minSlope"];

/** Separates items in an encoded list of ramp stops or discrete ranges. */
const ITEM_SEPARATOR = "~";
/** Separates the fields of one encoded ramp stop or discrete range. */
const FIELD_SEPARATOR = "*";

/** A short description of an option value for error messages. */
function describe(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object" && value !== null) return "an object";
  if (typeof value === "function") return "a function";
  return String(value);
}

function invalidOption(key: string, message: string): Error {
  return new Error(`Invalid aspect tile option "${key}": ${message}`);
}

/**
 * Validates aspect tile options, applies defaults, and parses colors. Options that are `undefined` count as not
 * set. Throws an `Error` with a message that says what is wrong for invalid options, including unknown option
 * names and unknown color scheme keys to catch typos.
 *
 * Colors in the result are `RGBA` arrays with alpha from 0 to 255, so the result is not options to normalize
 * again: as a `ColorInput` array, alpha is from 0 to 1.
 */
export function normalizeOptions(
  options: AspectTileOptions = {},
): NormalizedAspectTileOptions {
  if (Object.prototype.toString.call(options) !== "[object Object]") {
    throw new Error(
      `Invalid aspect tile options: expected an object, got ${describe(options)}`,
    );
  }
  for (const key of Object.keys(options)) {
    if (
      !OPTION_KEYS.includes(key) &&
      (options as { [key: string]: unknown })[key] !== undefined
    ) {
      throw new Error(
        `Unknown aspect tile option "${key}", expected one of ${OPTION_KEYS.map((k) => `"${k}"`).join(", ")}`,
      );
    }
  }
  const {
    colors = DEFAULT_COLOR_SCHEME,
    flatColor = "transparent",
    minSlope = DEFAULT_MIN_SLOPE,
  } = options;

  let parsedFlatColor;
  try {
    parsedFlatColor = parseColor(flatColor);
  } catch (error) {
    throw invalidOption("flatColor", (error as Error).message);
  }
  if (typeof minSlope !== "number" || !(minSlope >= 0 && minSlope < 90)) {
    throw invalidOption(
      "minSlope",
      `expected a number of degrees from 0 (inclusive) to 90 (exclusive), got ${describe(minSlope)}`,
    );
  }
  return {
    colors: normalizeColorScheme(colors),
    flatColor: parsedFlatColor,
    minSlope: minSlope === 0 ? 0 : minSlope, // no -0
  };
}

/**
 * Encodes normalized options as a deterministic URL query string, without a leading `?`. Keys are sorted, and
 * the result never contains `{` or `}`, which maplibre would treat as tile URL template placeholders:
 *
 * - `colors=discrete&flatColor=<rrggbbaa>&minSlope=<n>&ranges=<min>*<max>*<rrggbbaa>~<min>*<max>*<rrggbbaa>...`
 * - `colors=ramp&flatColor=<rrggbbaa>&minSlope=<n>&stops=<value>*<rrggbbaa>~<value>*<rrggbbaa>...`
 */
export function encodeOptions(options: NormalizedAspectTileOptions): string {
  const { colors, flatColor, minSlope } = options;
  const params: [string, string][] = [
    ["colors", colors.type],
    ["flatColor", colorToHex(flatColor)],
    ["minSlope", String(minSlope)],
  ];
  if (colors.type === "discrete") {
    params.push([
      "ranges",
      colors.ranges
        .map(({ min, max, color }) =>
          [String(min), String(max), colorToHex(color)].join(FIELD_SEPARATOR),
        )
        .join(ITEM_SEPARATOR),
    ]);
  } else if (colors.type === "ramp") {
    params.push([
      "stops",
      colors.stops
        .map(({ value, color }) =>
          [String(value), colorToHex(color)].join(FIELD_SEPARATOR),
        )
        .join(ITEM_SEPARATOR),
    ]);
  } else {
    throw new Error(
      `Invalid aspect color scheme: type: expected "discrete" or "ramp", got ${describe((colors as { type: unknown }).type)}`,
    );
  }
  return params
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join("&");
}

function invalidUrlOption(key: string, message: string): Error {
  return new Error(`Invalid aspect tile URL option "${key}": ${message}`);
}

/** Parses the query string part of `url` (everything after the first `?`) into decoded keys and raw values. */
function parseQuery(url: string): Map<string, string> {
  const params = new Map<string, string>();
  const query = url.slice(url.indexOf("?") + 1);
  for (const part of query.split("&")) {
    if (!part) continue;
    const equals = part.indexOf("=");
    const rawKey = equals >= 0 ? part.slice(0, equals) : part;
    let key;
    try {
      key = decodeURIComponent(rawKey);
    } catch (_error) {
      continue; // malformed, so not one of the keys this decodes
    }
    params.set(key, equals >= 0 ? part.slice(equals + 1) : "");
  }
  return params;
}

/** The decoded value of `key`, or `undefined` if it is not set. When `key` repeats, the last value wins. */
function getParam(
  params: Map<string, string>,
  key: string,
): string | undefined {
  const raw = params.get(key);
  if (raw === undefined) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch (_error) {
    throw invalidUrlOption(
      key,
      `malformed URL encoding ${JSON.stringify(raw)}`,
    );
  }
}

const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function decodeNumber(key: string, value: string): number {
  const number = Number(value);
  if (!NUMBER.test(value) || !Number.isFinite(number)) {
    throw invalidUrlOption(
      key,
      `expected a number, got ${JSON.stringify(value)}`,
    );
  }
  return number;
}

/** Decodes an `rrggbbaa` color into a CSS hex color string that parses back to exactly the same color. */
function decodeColor(key: string, value: string): string {
  try {
    hexToColor(value);
  } catch (error) {
    throw invalidUrlOption(key, (error as Error).message);
  }
  return `#${value}`;
}

/** Splits an encoded list of items with `fieldCount` fields each. */
function decodeList(
  params: Map<string, string>,
  key: string,
  type: string,
  fieldCount: number,
  format: string,
): string[][] {
  const value = getParam(params, key);
  if (value === undefined) {
    throw invalidUrlOption(key, `required when colors=${type}`);
  }
  return value.split(ITEM_SEPARATOR).map((item) => {
    const fields = item.split(FIELD_SEPARATOR);
    if (fields.length !== fieldCount) {
      throw invalidUrlOption(
        key,
        `expected items like ${format} separated by "${ITEM_SEPARATOR}", got ${JSON.stringify(item)}`,
      );
    }
    return fields;
  });
}

function decodeColorScheme(
  type: string,
  params: Map<string, string>,
): AspectColorScheme {
  switch (type) {
    case "discrete":
      return {
        type,
        ranges: decodeList(params, "ranges", type, 3, "min*max*rrggbbaa").map(
          ([min, max, color]) => ({
            min: decodeNumber("ranges", min),
            max: decodeNumber("ranges", max),
            color: decodeColor("ranges", color),
          }),
        ),
      };
    case "ramp":
      return {
        type,
        stops: decodeList(params, "stops", type, 2, "value*rrggbbaa").map(
          ([value, color]) => [
            decodeNumber("stops", value),
            decodeColor("stops", color),
          ],
        ),
      };
    default:
      throw invalidUrlOption(
        "colors",
        `expected "discrete" or "ramp", got ${JSON.stringify(type)}`,
      );
  }
}

/**
 * Decodes the options that `encodeOptions` encoded from a tile URL like `aspect-raster://12/34/56?colors=...`,
 * or from just its query string. Everything up to and including the first `?` is ignored. Options that are
 * missing get their defaults and unknown keys are ignored. Throws an `Error` for malformed values.
 *
 * `decodeOptions(encodeOptions(options))` is equal to `options` for any normalized `options`.
 */
export function decodeOptions(url: string): NormalizedAspectTileOptions {
  const params = parseQuery(url);
  const options: AspectTileOptions = {};
  const colors = getParam(params, "colors");
  if (colors !== undefined) {
    options.colors = decodeColorScheme(colors, params);
  }
  const flatColor = getParam(params, "flatColor");
  if (flatColor !== undefined) {
    options.flatColor = decodeColor("flatColor", flatColor);
  }
  const minSlope = getParam(params, "minSlope");
  if (minSlope !== undefined) {
    options.minSlope = decodeNumber("minSlope", minSlope);
  }
  // validates everything else and gives exactly the same result for options that are already normalized
  return normalizeOptions(options);
}
