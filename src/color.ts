import type { ColorInput, RGBA } from "./types";

/** CSS named colors (CSS Color Module Level 4), as `0xrrggbb`. */
const NAMED_COLORS: { [name: string]: number } = {
  aliceblue: 0xf0f8ff,
  antiquewhite: 0xfaebd7,
  aqua: 0x00ffff,
  aquamarine: 0x7fffd4,
  azure: 0xf0ffff,
  beige: 0xf5f5dc,
  bisque: 0xffe4c4,
  black: 0x000000,
  blanchedalmond: 0xffebcd,
  blue: 0x0000ff,
  blueviolet: 0x8a2be2,
  brown: 0xa52a2a,
  burlywood: 0xdeb887,
  cadetblue: 0x5f9ea0,
  chartreuse: 0x7fff00,
  chocolate: 0xd2691e,
  coral: 0xff7f50,
  cornflowerblue: 0x6495ed,
  cornsilk: 0xfff8dc,
  crimson: 0xdc143c,
  cyan: 0x00ffff,
  darkblue: 0x00008b,
  darkcyan: 0x008b8b,
  darkgoldenrod: 0xb8860b,
  darkgray: 0xa9a9a9,
  darkgreen: 0x006400,
  darkgrey: 0xa9a9a9,
  darkkhaki: 0xbdb76b,
  darkmagenta: 0x8b008b,
  darkolivegreen: 0x556b2f,
  darkorange: 0xff8c00,
  darkorchid: 0x9932cc,
  darkred: 0x8b0000,
  darksalmon: 0xe9967a,
  darkseagreen: 0x8fbc8f,
  darkslateblue: 0x483d8b,
  darkslategray: 0x2f4f4f,
  darkslategrey: 0x2f4f4f,
  darkturquoise: 0x00ced1,
  darkviolet: 0x9400d3,
  deeppink: 0xff1493,
  deepskyblue: 0x00bfff,
  dimgray: 0x696969,
  dimgrey: 0x696969,
  dodgerblue: 0x1e90ff,
  firebrick: 0xb22222,
  floralwhite: 0xfffaf0,
  forestgreen: 0x228b22,
  fuchsia: 0xff00ff,
  gainsboro: 0xdcdcdc,
  ghostwhite: 0xf8f8ff,
  gold: 0xffd700,
  goldenrod: 0xdaa520,
  gray: 0x808080,
  green: 0x008000,
  greenyellow: 0xadff2f,
  grey: 0x808080,
  honeydew: 0xf0fff0,
  hotpink: 0xff69b4,
  indianred: 0xcd5c5c,
  indigo: 0x4b0082,
  ivory: 0xfffff0,
  khaki: 0xf0e68c,
  lavender: 0xe6e6fa,
  lavenderblush: 0xfff0f5,
  lawngreen: 0x7cfc00,
  lemonchiffon: 0xfffacd,
  lightblue: 0xadd8e6,
  lightcoral: 0xf08080,
  lightcyan: 0xe0ffff,
  lightgoldenrodyellow: 0xfafad2,
  lightgray: 0xd3d3d3,
  lightgreen: 0x90ee90,
  lightgrey: 0xd3d3d3,
  lightpink: 0xffb6c1,
  lightsalmon: 0xffa07a,
  lightseagreen: 0x20b2aa,
  lightskyblue: 0x87cefa,
  lightslategray: 0x778899,
  lightslategrey: 0x778899,
  lightsteelblue: 0xb0c4de,
  lightyellow: 0xffffe0,
  lime: 0x00ff00,
  limegreen: 0x32cd32,
  linen: 0xfaf0e6,
  magenta: 0xff00ff,
  maroon: 0x800000,
  mediumaquamarine: 0x66cdaa,
  mediumblue: 0x0000cd,
  mediumorchid: 0xba55d3,
  mediumpurple: 0x9370db,
  mediumseagreen: 0x3cb371,
  mediumslateblue: 0x7b68ee,
  mediumspringgreen: 0x00fa9a,
  mediumturquoise: 0x48d1cc,
  mediumvioletred: 0xc71585,
  midnightblue: 0x191970,
  mintcream: 0xf5fffa,
  mistyrose: 0xffe4e1,
  moccasin: 0xffe4b5,
  navajowhite: 0xffdead,
  navy: 0x000080,
  oldlace: 0xfdf5e6,
  olive: 0x808000,
  olivedrab: 0x6b8e23,
  orange: 0xffa500,
  orangered: 0xff4500,
  orchid: 0xda70d6,
  palegoldenrod: 0xeee8aa,
  palegreen: 0x98fb98,
  paleturquoise: 0xafeeee,
  palevioletred: 0xdb7093,
  papayawhip: 0xffefd5,
  peachpuff: 0xffdab9,
  peru: 0xcd853f,
  pink: 0xffc0cb,
  plum: 0xdda0dd,
  powderblue: 0xb0e0e6,
  purple: 0x800080,
  rebeccapurple: 0x663399,
  red: 0xff0000,
  rosybrown: 0xbc8f8f,
  royalblue: 0x4169e1,
  saddlebrown: 0x8b4513,
  salmon: 0xfa8072,
  sandybrown: 0xf4a460,
  seagreen: 0x2e8b57,
  seashell: 0xfff5ee,
  sienna: 0xa0522d,
  silver: 0xc0c0c0,
  skyblue: 0x87ceeb,
  slateblue: 0x6a5acd,
  slategray: 0x708090,
  slategrey: 0x708090,
  snow: 0xfffafa,
  springgreen: 0x00ff7f,
  steelblue: 0x4682b4,
  tan: 0xd2b48c,
  teal: 0x008080,
  thistle: 0xd8bfd8,
  tomato: 0xff6347,
  turquoise: 0x40e0d0,
  violet: 0xee82ee,
  wheat: 0xf5deb3,
  white: 0xffffff,
  whitesmoke: 0xf5f5f5,
  yellow: 0xffff00,
  yellowgreen: 0x9acd32,
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Rounds a channel to the nearest integer (halves round up) and clamps it from 0 to 255. `NaN` becomes 0. */
const toByte = (value: number) =>
  value > 0 ? (value < 255 ? Math.round(value) : 255) : 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** CSS whitespace: space, tab, line feed, carriage return and form feed (not other Unicode spaces, unlike `\s`). */
const WHITESPACE = /[ \t\n\r\f]+/;

const isWhitespace = (code: number) =>
  code === 32 || code === 9 || code === 10 || code === 13 || code === 12;

/**
 * Removes leading and trailing CSS whitespace. Unlike `String.prototype.trim`, other Unicode spaces (no-break space,
 * byte order mark...) are kept so that they make the color invalid, like in CSS.
 */
function trimWhitespace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isWhitespace(text.charCodeAt(start))) start++;
  while (end > start && isWhitespace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}

/**
 * Lowercases ASCII letters only, since CSS keywords are ASCII case-insensitive: `toLowerCase` alone would also turn
 * the Kelvin sign U+212A into "k" and accept `"blac\u212a"` as black.
 */
const toAsciiLowerCase = (text: string) =>
  text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** Only the first items of an array fit in a (truncated) description, so huge arrays are not walked. */
const MAX_DESCRIBED_ITEMS = 100;

/**
 * Describes any value for an error message. Never throws, even for `undefined`, symbols, BigInts or circular
 * objects that `JSON.stringify` rejects, so that errors about invalid colors are always the intended error.
 */
function describe(value: unknown, nested = false): string {
  let text: string;
  try {
    if (typeof value === "string") {
      text = JSON.stringify(value);
    } else if (Array.isArray(value)) {
      if (nested) {
        text = "[...]";
      } else {
        // Each item takes at least 2 characters with its ", " separator, so more than MAX_DESCRIBED_ITEMS items are
        // always truncated below, and the first ones give the same description. Holes stay holes, shown as nothing.
        const items: unknown[] = Array.prototype.slice.call(
          value,
          0,
          MAX_DESCRIBED_ITEMS,
        );
        text = `[${items.map((item) => describe(item, true)).join(", ")}]`;
      }
    } else if (
      value &&
      (typeof value === "object" || typeof value === "function")
    ) {
      text = nested
        ? "{...}"
        : (JSON.stringify(value) ?? Object.prototype.toString.call(value));
    } else {
      text = String(value);
    }
  } catch (_error) {
    text = typeof value;
  }
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

function invalid(input: unknown, reason: string): Error {
  return new Error(`Invalid color ${describe(input)}: ${reason}`);
}

/** A CSS `<number>`, optionally followed by a unit such as `%` or `deg` (input is lowercased first). */
const DIMENSION = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]*)$/;

/** Parses a color function component into a finite number and a unit, treating `none` as 0. */
function parseComponent(
  token: string,
  name: string,
): { value: number; unit: string } {
  if (token === "none") return { value: 0, unit: "" };
  const match = DIMENSION.exec(token);
  const value = match ? Number(match[1]) : NaN;
  if (!match || !Number.isFinite(value)) {
    throw new Error(`invalid ${name} "${token}"`);
  }
  return { value, unit: match[2] };
}

/** Parses a number, or a percentage where 100% is `hundredPercent`. */
function parseNumberOrPercentage(
  token: string,
  name: string,
  hundredPercent: number,
): number {
  const { value, unit } = parseComponent(token, name);
  if (unit === "%") return (value * hundredPercent) / 100;
  if (unit === "") return value;
  throw new Error(`invalid ${name} "${token}"`);
}

/**
 * Parses a hue (unitless, `deg`, `grad`, `rad` or `turn`) into degrees. Other units are reduced to less than one turn
 * before converting them (exactly for `grad` and `turn`), so that huge finite angles wrap around like they do in
 * degrees instead of overflowing to infinity.
 */
function parseHue(token: string): number {
  const { value, unit } = parseComponent(token, "hue");
  let degrees = NaN;
  switch (unit) {
    case "":
    case "deg":
      degrees = value;
      break;
    case "grad":
      degrees = ((value % 400) * 360) / 400;
      break;
    case "rad":
      degrees = ((value % (2 * Math.PI)) * 180) / Math.PI;
      break;
    case "turn":
      degrees = (value % 1) * 360;
      break;
  }
  if (!Number.isFinite(degrees)) throw new Error(`invalid hue "${token}"`);
  return degrees;
}

/** Parses an alpha component (a number from 0 to 1 or a percentage) into a byte; 255 (opaque) when absent. */
function parseAlpha(token: string | undefined): number {
  if (token === undefined) return 255;
  return toByte(parseNumberOrPercentage(token, "alpha", 1) * 255);
}

/**
 * Splits the body of a color function into its 3 channels and optional alpha, in either the legacy comma syntax
 * `rgb(1, 2, 3, 0.5)` or the modern space syntax `rgb(1 2 3 / 0.5)`.
 */
function splitArguments(body: string): {
  channels: string[];
  alpha?: string;
  legacy: boolean;
} {
  if (body.includes(",")) {
    if (body.includes("/")) {
      throw new Error(`cannot mix comma-separated values with "/ alpha"`);
    }
    const parts = body.split(",").map(trimWhitespace);
    if (parts.length !== 3 && parts.length !== 4) {
      throw new Error(
        `expected 3 or 4 comma-separated values, got ${parts.length}`,
      );
    }
    if (parts.includes("none")) {
      throw new Error(`"none" is not allowed with comma-separated values`);
    }
    return { channels: parts.slice(0, 3), alpha: parts[3], legacy: true };
  }
  const [channels, alpha, ...extra] = body.split("/");
  if (extra.length > 0) throw new Error(`expected at most one "/"`);
  const parts = channels.split(WHITESPACE).filter(Boolean);
  if (parts.length !== 3) {
    throw new Error(`expected 3 space-separated values, got ${parts.length}`);
  }
  return {
    channels: parts,
    alpha: alpha === undefined ? undefined : trimWhitespace(alpha),
    legacy: false,
  };
}

const RGB_NAMES = ["red channel", "green channel", "blue channel"];

function parseRgbFunction(body: string): RGBA {
  const { channels, alpha, legacy } = splitArguments(body);
  const percentages = channels.filter((c) => c.endsWith("%")).length;
  if (legacy && percentages !== 0 && percentages !== 3) {
    throw new Error(
      "cannot mix numbers and percentages with comma-separated values",
    );
  }
  const [r, g, b] = channels.map((channel, i) =>
    toByte(parseNumberOrPercentage(channel, RGB_NAMES[i], 255)),
  );
  return [r, g, b, parseAlpha(alpha)];
}

/**
 * Converts HSL to unrounded RGB channels from 0 to 255, with the CSS Color 4 algorithm. Hue is in degrees,
 * saturation and lightness are percentages from 0 to 100. The arithmetic is arranged so that integer inputs only
 * round once, so values that are exactly halfway between two integers (common with integer inputs) are exact,
 * and round up like the spec's exact math.
 */
function hslToRgb(
  hue: number,
  saturation: number,
  lightness: number,
): [number, number, number] {
  const h = ((hue % 360) + 360) % 360;
  const chroma = saturation * Math.min(lightness, 100 - lightness);
  const channel = (n: number) => {
    const k = (n * 30 + h) % 360;
    const t = Math.max(-30, Math.min(k - 90, 270 - k, 30));
    return (255 * (lightness * 3000 - chroma * t)) / 300000;
  };
  return [channel(0), channel(8), channel(4)];
}

function parseHslFunction(body: string): RGBA {
  const { channels, alpha, legacy } = splitArguments(body);
  if (legacy && !(channels[1].endsWith("%") && channels[2].endsWith("%"))) {
    throw new Error(
      "saturation and lightness must be percentages with comma-separated values",
    );
  }
  const hue = parseHue(channels[0]);
  const saturation = parseNumberOrPercentage(channels[1], "saturation", 100);
  const lightness = parseNumberOrPercentage(channels[2], "lightness", 100);
  const [r, g, b] = hslToRgb(
    hue,
    clamp(saturation, 0, 100),
    clamp(lightness, 0, 100),
  );
  return [toByte(r), toByte(g), toByte(b), parseAlpha(alpha)];
}

function parseHwbFunction(body: string): RGBA {
  const { channels, alpha, legacy } = splitArguments(body);
  if (legacy) throw new Error("hwb() does not allow comma-separated values");
  const hue = parseHue(channels[0]);
  const white = clamp(
    parseNumberOrPercentage(channels[1], "whiteness", 100),
    0,
    100,
  );
  const black = clamp(
    parseNumberOrPercentage(channels[2], "blackness", 100),
    0,
    100,
  );
  if (white + black >= 100) {
    const gray = toByte((255 * white) / (white + black));
    return [gray, gray, gray, parseAlpha(alpha)];
  }
  const [r, g, b] = hslToRgb(hue, 100, 50).map((channel) =>
    toByte((channel * (100 - white - black) + 255 * white) / 100),
  );
  return [r, g, b, parseAlpha(alpha)];
}

function parseHex(hex: string): RGBA | undefined {
  if (!/^[0-9a-f]+$/i.test(hex)) return undefined;
  if (hex.length === 3 || hex.length === 4) {
    const channels = hex.split("").map((c) => parseInt(c + c, 16));
    return [channels[0], channels[1], channels[2], channels[3] ?? 255];
  }
  if (hex.length === 6 || hex.length === 8) {
    const channels = (hex.match(/../g) || []).map((c) => parseInt(c, 16));
    return [channels[0], channels[1], channels[2], channels[3] ?? 255];
  }
  return undefined;
}

function parseColorString(input: string): RGBA {
  const color = toAsciiLowerCase(trimWhitespace(input));
  if (color.startsWith("#")) {
    const parsed = parseHex(color.slice(1));
    if (!parsed) {
      throw invalid(input, "expected #rgb, #rgba, #rrggbb or #rrggbbaa");
    }
    return parsed;
  }
  if (color === "transparent") return [0, 0, 0, 0];
  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, color)) {
    const named = NAMED_COLORS[color];
    return [(named >> 16) & 255, (named >> 8) & 255, named & 255, 255];
  }
  const match = /^([a-z][a-z0-9-]*)\(([\s\S]*)\)$/.exec(color);
  if (!match) {
    throw invalid(
      input,
      "expected a hex color, rgb(), hsl(), hwb(), a CSS color name or transparent",
    );
  }
  const [, name, body] = match;
  let parse: (body: string) => RGBA;
  switch (name) {
    case "rgb":
    case "rgba":
      parse = parseRgbFunction;
      break;
    case "hsl":
    case "hsla":
      parse = parseHslFunction;
      break;
    case "hwb":
      parse = parseHwbFunction;
      break;
    default:
      throw invalid(input, `unsupported color function ${name}()`);
  }
  try {
    return parse(body);
  } catch (error) {
    throw invalid(input, (error as Error).message);
  }
}

/**
 * Parses a color into RGBA bytes. Throws an `Error` starting with `Invalid color` if it is not valid.
 *
 * Accepts CSS color strings, ASCII case-insensitive and with surrounding CSS whitespace (spaces, tabs, line breaks
 * and form feeds, but not other Unicode spaces) ignored:
 * - hex `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa`
 * - `rgb()` / `rgba()`, `hsl()` / `hsla()` and `hwb()` in the modern space syntax with optional `/ alpha`
 *   (`rgb(255 136 0 / 50%)`), or (except `hwb()`) the legacy comma syntax (`rgba(255, 136, 0, 0.5)`), with the
 *   same rules as CSS Color 4: numbers, percentages, `none`, hue units `deg`, `grad`, `rad` and `turn`
 * - the 148 CSS named colors and `transparent`
 *
 * Other CSS color functions (`lab()`, `color()`...), `currentcolor` and `calc()` are not supported.
 *
 * Also accepts `[r, g, b]` and `[r, g, b, a]` arrays with `r`, `g`, `b` from 0 to 255 and `a` from 0 to 1.
 *
 * Out-of-range values are clamped, hues wrap around, and each channel is rounded to the nearest integer from 0
 * to 255 (halves round up), so alpha 0.5 becomes 128.
 */
export function parseColor(input: ColorInput): RGBA {
  if (typeof input === "string") {
    return parseColorString(input);
  }
  if (
    Array.isArray(input) &&
    (input.length === 3 || input.length === 4) &&
    Array.from(input).every(isFiniteNumber)
  ) {
    const [r, g, b, a = 1] = input;
    return [toByte(r), toByte(g), toByte(b), toByte(a * 255)];
  }
  throw invalid(
    input,
    "expected a CSS color string or an [r, g, b] or [r, g, b, a] array of finite numbers",
  );
}

/**
 * Encodes a color as 8 lowercase hex digits `rrggbbaa`, without a leading `#`. Channels are rounded and clamped
 * from 0 to 255 first (`NaN` becomes 0), so the result is always 8 hex digits.
 */
export function colorToHex(color: RGBA): string {
  let hex = "";
  for (let i = 0; i < 4; i++) {
    hex += toByte(color[i]).toString(16).padStart(2, "0");
  }
  return hex;
}

/** Decodes exactly 8 hex digits `rrggbbaa` (as produced by `colorToHex`) into a color. Throws otherwise. */
export function hexToColor(hex: string): RGBA {
  if (typeof hex !== "string" || !/^[0-9a-f]{8}$/i.test(hex)) {
    throw invalid(hex, "expected 8 hex digits rrggbbaa");
  }
  return parseHex(hex) as RGBA;
}
