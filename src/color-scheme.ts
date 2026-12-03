import { parseColor } from "./color";
import type {
  AspectColorScheme,
  ColorInput,
  DiscreteColorScheme,
  NormalizedColorScheme,
  NormalizedDiscreteColorScheme,
  NormalizedRampColorScheme,
  RampColorsColorScheme,
  RGBA,
} from "./types";

/** Number of bins in a color lookup table built by `buildColorLut`: one per 0.1 degree of aspect. */
export const LUT_BINS = 3600;

/**
 * Ready-made color schemes. They are plain objects, so you can copy one and tweak it, for example
 * `{...colorSchemes.eightDirections, ranges: colorSchemes.eightDirections.ranges.slice(0, 4)}`.
 */
export const colorSchemes: {
  /**
   * 8 compass directions, each a 45 degree sector centered on its direction: N red, NE orange, E yellow,
   * SE green, S cyan, SW light blue, W blue, NW magenta.
   */
  eightDirections: DiscreteColorScheme;
  /** 4 compass directions, each a 90 degree sector centered on its direction: N blue, E green, S red, W orange. */
  fourDirections: DiscreteColorScheme;
  /**
   * Continuous hue wheel: red at north (0), yellow at 60, green at 120, cyan at south (180), blue at 240,
   * magenta at 300, and back to red at north, seamless across north.
   */
  hueWheel: RampColorsColorScheme;
} = {
  eightDirections: {
    type: "discrete",
    ranges: [
      { min: 337.5, max: 22.5, color: "#ff0000" }, // N
      { min: 22.5, max: 67.5, color: "#ffa600" }, // NE
      { min: 67.5, max: 112.5, color: "#ffff00" }, // E
      { min: 112.5, max: 157.5, color: "#00ff00" }, // SE
      { min: 157.5, max: 202.5, color: "#00ffff" }, // S
      { min: 202.5, max: 247.5, color: "#00a6ff" }, // SW
      { min: 247.5, max: 292.5, color: "#0000ff" }, // W
      { min: 292.5, max: 337.5, color: "#ff00ff" }, // NW
    ],
  },
  fourDirections: {
    type: "discrete",
    ranges: [
      { min: 315, max: 45, color: "#1f78b4" }, // N
      { min: 45, max: 135, color: "#33a02c" }, // E
      { min: 135, max: 225, color: "#e31a1c" }, // S
      { min: 225, max: 315, color: "#ff7f00" }, // W
    ],
  },
  hueWheel: {
    type: "ramp",
    colors: [
      "#ff0000",
      "#ffff00",
      "#00ff00",
      "#00ffff",
      "#0000ff",
      "#ff00ff",
      "#ff0000",
    ],
    range: [0, 360],
  },
};

/** The color scheme used when `colors` is not set: `colorSchemes.eightDirections`. */
export const DEFAULT_COLOR_SCHEME: AspectColorScheme =
  colorSchemes.eightDirections;

/**
 * Slack allowed when checking that ramp stops span at most 360 degrees, so that floating point rounding when
 * shifting stops by whole turns never makes a valid (or already normalized) scheme invalid.
 */
const SPAN_TOLERANCE = 1e-9;

type NormalizedStop = NormalizedRampColorScheme["stops"][number];
/** Anything RGBA channels can be written to by index: an `RGBA` array or a `Uint8ClampedArray` lookup table. */
type ColorOutput = { [index: number]: number };

/** A short, safe description of an arbitrary value for error messages. */
function describe(value: unknown, depth = 0): string {
  let text: string | undefined;
  if (Array.isArray(value) && depth < 2) {
    text = `[${value.map((item) => describe(item, depth + 1)).join(", ")}]`;
  } else if (typeof value === "function") {
    text = "a function";
  } else if (
    typeof value === "string" ||
    (typeof value === "object" && value !== null)
  ) {
    try {
      text = JSON.stringify(value);
    } catch (_error) {
      // circular structures fall back to String()
    }
  }
  if (text === undefined) {
    try {
      text = String(value);
    } catch (_error) {
      // objects without a prototype (Object.create(null)) have no toString()
      text = Object.prototype.toString.call(value);
    }
  }
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

function invalidScheme(path: string, message: string): Error {
  return new Error(
    `Invalid aspect color scheme: ${path ? `${path}: ` : ""}${message}`,
  );
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isObject = (value: unknown): value is { [key: string]: unknown } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Turns -0 into 0, so normalized values print and compare the same as 0. */
const noNegativeZero = (value: number): number => (value === 0 ? 0 : value);

/**
 * `value` modulo 360, from 0 to 360 for finite values. Values from 0 (inclusive) to 360 (exclusive) come back
 * exactly as they are, and `%` is exact for positive values; a tiny negative value can round to 360, and -0 stays -0.
 */
function mod360(value: number): number {
  const result = value % 360;
  return result < 0 ? result + 360 : result;
}

function parseSchemeColor(input: unknown, path: string): RGBA {
  try {
    return parseColor(input as ColorInput);
  } catch (error) {
    throw invalidScheme(path, (error as Error).message);
  }
}

/** The keys each type of color scheme may have, and how to describe them in error messages. */
const SCHEME_KEYS = {
  discrete: { keys: ["type", "ranges"], expected: `"type" and "ranges"` },
  ramp: {
    keys: ["type", "stops", "colors", "range"],
    expected: `"type" and either "stops", or "colors" with an optional "range"`,
  },
};

/** Hints for unknown keys that are easy to mix up with a key of the same or the other type of scheme. */
const UNKNOWN_KEY_HINTS = new Map([
  ["discrete range", `did you mean "ranges"?`],
  ["discrete stops", `"stops" is for "ramp" schemes`],
  ["discrete colors", `"colors" is for "ramp" schemes`],
  ["ramp ranges", `did you mean "range"? "ranges" is for "discrete" schemes`],
]);

/**
 * Throws for keys that a scheme of this type does not have, which would otherwise be silently ignored, like
 * `ranges` instead of `range` on a ramp. Keys that are `undefined` count as not set. Fields of the items in
 * `ranges` and `stops` are not checked, so they can carry extra data like labels.
 */
function checkKeys(
  scheme: { [key: string]: unknown },
  type: keyof typeof SCHEME_KEYS,
) {
  const { keys, expected } = SCHEME_KEYS[type];
  for (const key of Object.keys(scheme)) {
    if (!keys.includes(key) && scheme[key] !== undefined) {
      const hint = UNKNOWN_KEY_HINTS.get(`${type} ${key}`);
      throw invalidScheme(
        "",
        `unknown key ${describe(key)} for a "${type}" scheme, expected ${expected}${hint ? ` (${hint})` : ""}`,
      );
    }
  }
}

function checkAngle(value: unknown, path: string): number {
  if (!isFiniteNumber(value) || value < 0 || value > 360) {
    throw invalidScheme(
      path,
      `expected a number from 0 to 360, got ${describe(value)}`,
    );
  }
  return noNegativeZero(value);
}

function normalizeDiscrete(scheme: {
  [key: string]: unknown;
}): NormalizedDiscreteColorScheme {
  const { ranges } = scheme;
  if (!Array.isArray(ranges) || ranges.length === 0) {
    throw invalidScheme(
      "ranges",
      `expected a non-empty array of {min, max, color} ranges, got ${describe(ranges)}`,
    );
  }
  const result: NormalizedDiscreteColorScheme["ranges"] = [];
  // index loop instead of map() so holes in sparse arrays are reported instead of skipped
  for (let i = 0; i < ranges.length; i++) {
    const range: unknown = ranges[i];
    const path = `ranges[${i}]`;
    if (!isObject(range)) {
      throw invalidScheme(
        path,
        `expected an object {min, max, color}, got ${describe(range)}`,
      );
    }
    const min = checkAngle(range.min, `${path}.min`);
    const max = checkAngle(range.max, `${path}.max`);
    if (min === max) {
      throw invalidScheme(
        path,
        `min and max must be different, got ${min} for both`,
      );
    }
    result.push({
      min,
      max,
      color: parseSchemeColor(range.color, `${path}.color`),
    });
  }
  return { type: "discrete", ranges: result };
}

function parseStops(stops: unknown): NormalizedStop[] {
  if (!Array.isArray(stops) || stops.length === 0) {
    throw invalidScheme(
      "stops",
      `expected a non-empty array of [aspect, color] stops, got ${describe(stops)}`,
    );
  }
  const parsed: (NormalizedStop & { index: number })[] = [];
  for (let i = 0; i < stops.length; i++) {
    const stop: unknown = stops[i];
    const path = `stops[${i}]`;
    if (!Array.isArray(stop) || stop.length !== 2) {
      const normalized = isObject(stop) && "value" in stop && "color" in stop;
      throw invalidScheme(
        path,
        `expected an [aspect, color] pair, got ${describe(stop)}${normalized ? " (stops of a normalized scheme are {value, color} objects, pass the scheme it was normalized from instead)" : ""}`,
      );
    }
    const value: unknown = stop[0];
    if (!isFiniteNumber(value)) {
      throw invalidScheme(
        `${path}[0]`,
        `expected a finite number, got ${describe(value)}`,
      );
    }
    parsed.push({
      value,
      color: parseSchemeColor(stop[1], `${path}[1]`),
      index: i,
    });
  }
  // stable sort: stops at the same aspect keep their order, so the later one is drawn from the edge onward
  parsed.sort((a, b) => a.value - b.value || a.index - b.index);
  return parsed.map(({ value, color }) => ({ value, color }));
}

function parseColorsRamp(colors: unknown, range: unknown): NormalizedStop[] {
  if (!Array.isArray(colors) || colors.length < 2) {
    throw invalidScheme(
      "colors",
      `expected an array of at least 2 colors, got ${describe(colors)}`,
    );
  }
  let start = 0;
  let end = 360;
  if (range !== undefined) {
    if (
      !Array.isArray(range) ||
      range.length !== 2 ||
      !isFiniteNumber(range[0]) ||
      !isFiniteNumber(range[1])
    ) {
      throw invalidScheme(
        "range",
        `expected [start, end] with finite numbers, got ${describe(range)}`,
      );
    }
    [start, end] = range;
    if (start === end) {
      throw invalidScheme(
        "range",
        `start and end must be different, got ${describe(range)}`,
      );
    }
    // a range that goes backwards wraps through north
    if (start > end) {
      end += 360;
      // From an aspect back to the same aspect, like [360, 0], is empty and would put every color at that one
      // aspect. Compared with a tolerance, because end + 360 can round to just above or just below start. Ranges
      // always go clockwise, so the message says how to get the counter-clockwise wheel [360, 0] may be meant as.
      if (Math.abs(end - start) <= SPAN_TOLERANCE) {
        throw invalidScheme(
          "range",
          `start and end must be different modulo 360 when the range wraps through north (for the whole circle, put the smaller number first, like [0, 360], and reverse "colors" to go counter-clockwise), got ${describe(range)}`,
        );
      }
    }
    if (end - start > 360 + SPAN_TOLERANCE) {
      throw invalidScheme(
        "range",
        `must span at most 360 degrees, got ${describe(range)}`,
      );
    }
    if (end < start) {
      throw invalidScheme(
        "range",
        `start must be less than end + 360 when the range wraps through north, got ${describe(range)}`,
      );
    }
  }
  const span = end - start;
  const last = colors.length - 1;
  const stops: NormalizedStop[] = [];
  for (let i = 0; i <= last; i++) {
    stops.push({
      value: i === last ? end : start + (span * i) / last,
      color: parseSchemeColor(colors[i], `colors[${i}]`),
    });
  }
  return stops;
}

/**
 * Shifts all stops by the same whole number of turns so the first stop is from 0 (inclusive) to 360 (exclusive),
 * then any aspect from 0 to 360 is in the domain of the stops at either itself or itself + 360.
 */
function shiftToFirstTurn(stops: NormalizedStop[]): NormalizedStop[] {
  const first = stops[0].value;
  let shift = Math.floor(first / 360) * 360;
  if (!(first - shift >= 0 && first - shift < 360)) {
    // rounding right at a whole turn, pin the first stop to exactly 0 instead
    shift = first;
  }
  return stops.map(({ value, color }) => ({
    value: noNegativeZero(value - shift),
    color,
  }));
}

function normalizeRamp(scheme: {
  [key: string]: unknown;
}): NormalizedRampColorScheme {
  const { stops, colors, range } = scheme;
  const hasStops = stops !== undefined;
  const hasColors = colors !== undefined;
  if (hasStops && hasColors) {
    throw invalidScheme(
      "",
      `a ramp needs either "stops" or "colors", not both`,
    );
  }
  if (!hasStops && !hasColors) {
    throw invalidScheme("", `a ramp needs either "stops" or "colors"`);
  }
  if (hasStops && range !== undefined) {
    throw invalidScheme(
      "range",
      `only allowed with "colors", not with "stops", got ${describe(range)}`,
    );
  }
  const sorted = hasStops ? parseStops(stops) : parseColorsRamp(colors, range);
  const shifted = shiftToFirstTurn(sorted);
  const last = shifted.length - 1;
  // Checked after shifting, for both forms, because shifting rounds and can push a span that was just under the
  // limit just over it. Then normalizing the normalized stops again (as decoding a tile URL does) always succeeds.
  if (shifted[last].value - shifted[0].value > 360 + SPAN_TOLERANCE) {
    throw hasStops
      ? invalidScheme(
          "stops",
          `must span at most 360 degrees, got ${sorted[0].value} to ${sorted[last].value}`,
        )
      : invalidScheme(
          "range",
          `must span at most 360 degrees, got ${describe(range)}`,
        );
  }
  return { type: "ramp", stops: shifted };
}

/**
 * Validates a color scheme and normalizes it: parses all colors, sorts ramp stops, converts the `colors` + `range`
 * ramp form into stops, and shifts ramp stops by whole turns so the first stop is from 0 (inclusive) to 360
 * (exclusive). Never modifies `scheme`, and the result shares no objects with it.
 *
 * Colors in the result are `RGBA` arrays with alpha from 0 to 255, so the result is not a scheme to normalize
 * again: as a `ColorInput` array, alpha is from 0 to 1.
 *
 * Throws an `Error` with a message that names the invalid field for an invalid scheme, for example
 * `Invalid aspect color scheme: ranges[2].color: Invalid color "nope"`. Keys that the scheme's type does not have
 * are invalid too (unless they are `undefined`), to catch typos like `ranges` instead of `range` on a ramp.
 */
export function normalizeColorScheme(
  scheme: AspectColorScheme,
): NormalizedColorScheme {
  if (!isObject(scheme)) {
    throw invalidScheme(
      "",
      `expected an object with type "discrete" or "ramp", got ${describe(scheme)}`,
    );
  }
  const { type } = scheme;
  switch (type) {
    case "discrete":
      checkKeys(scheme, type);
      return normalizeDiscrete(scheme);
    case "ramp":
      checkKeys(scheme, type);
      return normalizeRamp(scheme);
    default:
      throw invalidScheme(
        "type",
        `expected "discrete" or "ramp", got ${describe(type)}`,
      );
  }
}

/** Rounds a channel value to an integer from 0 to 255 (never -0). */
const toByte = (value: number): number =>
  value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);

function writeRgba(color: RGBA, out: ColorOutput, offset: number) {
  out[offset] = color[0];
  out[offset + 1] = color[1];
  out[offset + 2] = color[2];
  out[offset + 3] = color[3];
}

function writeTransparent(out: ColorOutput, offset: number) {
  out[offset] = 0;
  out[offset + 1] = 0;
  out[offset + 2] = 0;
  out[offset + 3] = 0;
}

/**
 * Writes the color a fraction `f` of the way from `c0` to `c1`, interpolated with premultiplied alpha like CSS
 * gradients, so fading to `"transparent"` keeps the hue instead of darkening. A result whose alpha rounds to 0
 * is `[0, 0, 0, 0]`. With `f = 0` the result is exactly `c0` (when it is not transparent): `c0[i] * a0 / a0` is
 * exact for integer channels.
 */
function writeInterpolated(
  c0: RGBA,
  c1: RGBA,
  f: number,
  out: ColorOutput,
  offset: number,
) {
  const a0 = c0[3];
  const a1 = c1[3];
  if (a0 === a1) {
    if (a0 === 0) {
      writeTransparent(out, offset);
      return;
    }
    // premultiplying by the same alpha cancels out
    out[offset] = toByte(c0[0] + (c1[0] - c0[0]) * f);
    out[offset + 1] = toByte(c0[1] + (c1[1] - c0[1]) * f);
    out[offset + 2] = toByte(c0[2] + (c1[2] - c0[2]) * f);
    out[offset + 3] = a0;
    return;
  }
  const alpha = a0 + (a1 - a0) * f;
  const alphaByte = toByte(alpha);
  if (alphaByte === 0) {
    writeTransparent(out, offset);
    return;
  }
  for (let channel = 0; channel < 3; channel++) {
    const p0 = c0[channel] * a0;
    const p1 = c1[channel] * a1;
    out[offset + channel] = toByte((p0 + (p1 - p0) * f) / alpha);
  }
  out[offset + 3] = alphaByte;
}

/** Index of the last stop whose value is at most `t`, given that the first stop's value is at most `t`. */
function lastStopAtOrBefore(stops: NormalizedStop[], t: number): number {
  let lo = 0;
  let hi = stops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (stops[mid].value <= t) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/** Writes the color for `aspect` to `out` at `offset`, without allocating. */
function writeColorForAspect(
  scheme: NormalizedColorScheme,
  aspect: number,
  out: ColorOutput,
  offset: number,
) {
  if (!Number.isFinite(aspect)) {
    writeTransparent(out, offset);
    return;
  }
  let a = mod360(aspect);
  if (!(a > 0 && a < 360)) a = 0; // -0, or 360 from a tiny negative aspect

  if (scheme.type === "discrete") {
    const ranges = scheme.ranges;
    for (let i = 0; i < ranges.length; i++) {
      const { min, max } = ranges[i];
      if (min < max ? a >= min && a < max : a >= min || a < max) {
        writeRgba(ranges[i].color, out, offset);
        return;
      }
    }
    writeTransparent(out, offset);
    return;
  }

  const stops = scheme.stops;
  const last = stops.length - 1;
  if (last <= 0) {
    if (last === 0) {
      writeRgba(stops[0].color, out, offset);
    } else {
      writeTransparent(out, offset);
    }
    return;
  }
  const start = stops[0].value;
  const end = stops[last].value;
  let t = a;
  if (t < start || t > end) {
    t = a + 360;
    if (t < start || t > end) {
      // outside of the stops: use the end that is closer around the circle, the last stop on a tie
      const toStart = mod360(start - a);
      const fromEnd = mod360(a - end);
      writeRgba(
        toStart < fromEnd ? stops[0].color : stops[last].color,
        out,
        offset,
      );
      return;
    }
  }
  const i = lastStopAtOrBefore(stops, t);
  const from = stops[i];
  if (i === last) {
    writeRgba(from.color, out, offset);
    return;
  }
  // exactly at a stop this interpolates with f = 0, which is exactly the stop color, or [0, 0, 0, 0] when it is
  // transparent like any other transparent interpolated color
  const to = stops[i + 1];
  writeInterpolated(
    from.color,
    to.color,
    (t - from.value) / (to.value - from.value),
    out,
    offset,
  );
}

/**
 * The exact color for an aspect in compass degrees (any number, taken modulo 360). Non-finite aspects are
 * transparent. Returns a new array every time.
 *
 * The color is an `RGBA` array `[r, g, b, a]` with every channel, including alpha, an integer from 0 to 255, so as a
 * CSS color it is `rgba(r, g, b, a / 255)`. That makes it different from a `ColorInput` array, whose alpha is from
 * 0 to 1 like CSS: to use it as a `ColorInput`, for example as `flatColor` or in another scheme, pass
 * `[r, g, b, a / 255]`. Passed as it is, any alpha other than 0 becomes opaque.
 *
 * - Discrete schemes use the first range that contains the aspect, or transparent if none does.
 * - Ramps interpolate between the stops on either side of the aspect with premultiplied alpha, and interpolated
 *   colors that are fully transparent are `[0, 0, 0, 0]`. Exactly at a stop, the color is that stop's color (the
 *   later one for duplicate stops). Outside of the stops, the color is the color of the end stop that is closer
 *   around the circle (the last stop when both are equally close).
 */
export function colorForAspect(
  scheme: NormalizedColorScheme,
  aspect: number,
): RGBA {
  const result: RGBA = [0, 0, 0, 0];
  writeColorForAspect(scheme, aspect, result, 0);
  return result;
}

/**
 * Builds a lookup table of `LUT_BINS` RGBA colors (`LUT_BINS * 4` bytes). Bin `i` holds the color for aspect
 * `(i + 0.5) * 360 / LUT_BINS` degrees, so the color for aspect `a` (0 <= a < 360) is at bin
 * `Math.floor(a * LUT_BINS / 360)`.
 */
export function buildColorLut(
  scheme: NormalizedColorScheme,
): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(LUT_BINS * 4);
  for (let i = 0; i < LUT_BINS; i++) {
    writeColorForAspect(scheme, ((i + 0.5) * 360) / LUT_BINS, lut, i * 4);
  }
  return lut;
}
