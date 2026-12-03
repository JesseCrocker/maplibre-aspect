import { readFileSync } from "fs";
import { join } from "path";
import { colorToHex, hexToColor, parseColor } from "./color";
import type { ColorInput, RGBA } from "./types";

/** Asserts that `parseColor` throws a plain `Error` (not a `TypeError` from the error path itself). */
function expectInvalid(input: unknown, message?: string | RegExp): Error {
  let error: unknown;
  try {
    parseColor(input as ColorInput);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).constructor).toBe(Error);
  expect((error as Error).message).toMatch(/^Invalid color /);
  if (message !== undefined) expect((error as Error).message).toMatch(message);
  return error as Error;
}

/** Deterministic pseudo random numbers from 0 to 1 (mulberry32). */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RED: RGBA = [255, 0, 0, 255];
const LIME: RGBA = [0, 255, 0, 255];
const BLUE: RGBA = [0, 0, 255, 255];
const YELLOW: RGBA = [255, 255, 0, 255];
const CYAN: RGBA = [0, 255, 255, 255];
const MAGENTA: RGBA = [255, 0, 255, 255];
const WHITE: RGBA = [255, 255, 255, 255];
const BLACK: RGBA = [0, 0, 0, 255];
const GRAY: RGBA = [128, 128, 128, 255];

describe("hex", () => {
  test.each<[string, RGBA]>([
    ["#f80", [255, 136, 0, 255]],
    ["#F80", [255, 136, 0, 255]],
    ["#f80c", [255, 136, 0, 204]],
    ["#F80C", [255, 136, 0, 204]],
    ["#ff8800", [255, 136, 0, 255]],
    ["#FF8800", [255, 136, 0, 255]],
    ["#ff8800cc", [255, 136, 0, 204]],
    ["#FF8800CC", [255, 136, 0, 204]],
    ["#Ff8800cC", [255, 136, 0, 204]],
    ["#aBc", [170, 187, 204, 255]],
    ["#abcd", [170, 187, 204, 221]],
    ["#000", BLACK],
    ["#fff", WHITE],
    ["#fff0", [255, 255, 255, 0]],
    ["#00000000", [0, 0, 0, 0]],
    ["#ffffffff", WHITE],
    ["#01020304", [1, 2, 3, 4]],
    ["#123456", [0x12, 0x34, 0x56, 255]],
    ["  #ff8800\n", [255, 136, 0, 255]],
    ["\t#abc ", [170, 187, 204, 255]],
    [" \n #12345678 \r\n", [0x12, 0x34, 0x56, 0x78]],
  ])("%j", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  test.each([
    "#",
    "#1",
    "#12",
    "#12345",
    "#1234567",
    "#123456789",
    "#1234567890",
    "#ggg",
    "#12345g",
    "#ff880g",
    "#ff 800",
    "# fff",
    "##fff",
    "#-12",
    "#0xfff",
    "#ff8800 cc",
  ])("invalid %j", (input) => {
    expectInvalid(
      input,
      `Invalid color ${JSON.stringify(input)}: expected #rgb, #rgba, #rrggbb or #rrggbbaa`,
    );
  });

  test("hex digits without #", () => {
    expectInvalid("fff");
    expectInvalid("ff8800");
    expectInvalid("0xff8800");
  });
});

describe("rgb()", () => {
  test.each<[string, RGBA]>([
    // legacy comma syntax
    ["rgb(255, 136, 0)", [255, 136, 0, 255]],
    ["rgb(255,136,0)", [255, 136, 0, 255]],
    ["rgba(255, 136, 0, 0.5)", [255, 136, 0, 128]],
    ["rgb(255, 136, 0, 0.5)", [255, 136, 0, 128]],
    ["rgba(255, 136, 0)", [255, 136, 0, 255]],
    ["rgba(255, 136, 0, 50%)", [255, 136, 0, 128]],
    ["rgb(100%, 50%, 0%)", [255, 128, 0, 255]],
    ["rgb(10%, 20%, 30%, 40%)", [26, 51, 77, 102]],
    // modern space syntax
    ["rgb(255 136 0)", [255, 136, 0, 255]],
    ["rgb(255 136 0 / 0.5)", [255, 136, 0, 128]],
    ["rgb(255 136 0 / 50%)", [255, 136, 0, 128]],
    ["rgb(255 136 0/0.5)", [255, 136, 0, 128]],
    ["rgba(255 136 0 / 1)", [255, 136, 0, 255]],
    ["rgba(255 136 0)", [255, 136, 0, 255]],
    ["rgb(100% 50% 0%)", [255, 128, 0, 255]],
    ["rgb(255 50% 0)", [255, 128, 0, 255]],
    // percentages, verified against Chrome
    ["rgb(10% 20% 30%)", [26, 51, 77, 255]],
    ["rgb(12.5% 50% 99.9%)", [32, 128, 255, 255]],
    ["rgb(0.5% 99.5% 98.5%)", [1, 254, 251, 255]],
    // clamping
    ["rgb(300, -5, 0)", [255, 0, 0, 255]],
    ["rgb(300 -5 0)", [255, 0, 0, 255]],
    ["rgb(150%, -50%, 0%)", [255, 0, 0, 255]],
    ["rgb(0 0 0 / 2)", [0, 0, 0, 255]],
    ["rgb(0 0 0 / -1)", [0, 0, 0, 0]],
    ["rgba(0, 0, 0, 2)", [0, 0, 0, 255]],
    ["rgba(0, 0, 0, -1)", [0, 0, 0, 0]],
    ["rgb(0 0 0 / 150%)", [0, 0, 0, 255]],
    ["rgb(0 0 0 / -10%)", [0, 0, 0, 0]],
    // decimals and rounding (halves round up)
    ["rgb(127.5 0 0)", [128, 0, 0, 255]],
    ["rgb(0.5 1.5 2.5)", [1, 2, 3, 255]],
    ["rgb(-0.5 254.5 255.5)", [0, 255, 255, 255]],
    ["rgb(1.4999 0 0)", [1, 0, 0, 255]],
    ["rgb(0 0 0 / 0.5)", [0, 0, 0, 128]],
    ["rgb(0 0 0 / 0.3)", [0, 0, 0, 77]],
    ["rgb(0 0 0 / 0.25)", [0, 0, 0, 64]],
    ["rgb(0 0 0 / .1)", [0, 0, 0, 26]],
    ["rgb(0 0 0 / 0)", [0, 0, 0, 0]],
    ["rgb(0 0 0 / 1)", [0, 0, 0, 255]],
    ["rgb(0 0 0 / 0.001)", [0, 0, 0, 0]],
    ["rgb(0 0 0 / 0.002)", [0, 0, 0, 1]],
    // number syntax
    ["rgb(1e2 0 0)", [100, 0, 0, 255]],
    ["rgb(1E2 0 0)", [100, 0, 0, 255]],
    ["rgb(1e1 2e+1 3e-1)", [10, 20, 0, 255]],
    ["rgb(1.5e1 0 0)", [15, 0, 0, 255]],
    ["rgb(+5 0 0)", [5, 0, 0, 255]],
    ["rgb(.5 0 0)", [1, 0, 0, 255]],
    ["rgb(5e1% 0 0)", [128, 0, 0, 255]],
    ["rgb(0 0 0 / 5e-1)", [0, 0, 0, 128]],
    ["rgb(-0 0 0)", [0, 0, 0, 255]],
    ["rgb(0255 0 0)", [255, 0, 0, 255]],
    // none
    ["rgb(none 136 0)", [0, 136, 0, 255]],
    ["rgb(none none none)", BLACK],
    ["rgb(255 136 0 / none)", [255, 136, 0, 0]],
    ["rgb(NONE 136 0 / NONE)", [0, 136, 0, 0]],
    // case and whitespace
    ["RGB(255, 136, 0)", [255, 136, 0, 255]],
    ["RgBa(255 136 0 / 50%)", [255, 136, 0, 128]],
    ["  rgb( 255 , 136 , 0 )  ", [255, 136, 0, 255]],
    ["rgb(  255   136\t0  /  0.5  )", [255, 136, 0, 128]],
    ["rgb(255\n136\n0)", [255, 136, 0, 255]],
    ["rgb(\t255,\n136,\r\n0)", [255, 136, 0, 255]],
  ])("%j", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  test.each<[string, string | RegExp]>([
    ["rgb(1, 2)", "expected 3 or 4 comma-separated values, got 2"],
    ["rgb(1, 2, 3, 4, 5)", "expected 3 or 4 comma-separated values, got 5"],
    ["rgba(1, 2, 3, 0.5, 1)", "expected 3 or 4 comma-separated values"],
    ["rgb(1 2)", "expected 3 space-separated values, got 2"],
    ["rgb(1 2 3 4)", "expected 3 space-separated values, got 4"],
    ["rgb(1 2 3 4 / 0.5)", "expected 3 space-separated values, got 4"],
    ["rgb(1, 2, 3 / 0.5)", 'cannot mix comma-separated values with "/ alpha"'],
    ["rgb(1,2,3/0.5)", 'cannot mix comma-separated values with "/ alpha"'],
    ["rgb(1 2 3 / 4 / 5)", 'expected at most one "/"'],
    ["rgb()", "expected 3 space-separated values, got 0"],
    ["rgb( )", "expected 3 space-separated values, got 0"],
    ["rgb(/ 0.5)", "expected 3 space-separated values, got 0"],
    ["rgb(1 2 3 /)", 'invalid alpha ""'],
    ["rgb(1 2 3 / )", 'invalid alpha ""'],
    ["rgb(1, 2, 3,)", 'invalid alpha ""'],
    ["rgb(,1, 2, 3)", 'invalid red channel ""'],
    ["rgb(1,,3)", 'invalid green channel ""'],
    ["rgb(1, 2 3)", "expected 3 or 4 comma-separated values, got 2"],
    ["rgb(1, 2 3, 4)", 'invalid green channel "2 3"'],
    ["rgb(1 2 x)", 'invalid blue channel "x"'],
    ["rgb(1 2 3 / x)", 'invalid alpha "x"'],
    ["rgb(1px 2 3)", 'invalid red channel "1px"'],
    ["rgb(1deg 2 3)", 'invalid red channel "1deg"'],
    ["rgb(0x10 0 0)", 'invalid red channel "0x10"'],
    ["rgb(1. 2 3)", 'invalid red channel "1."'],
    ["rgb(e1 2 3)", 'invalid red channel "e1"'],
    ["rgb(1e 2 3)", 'invalid red channel "1e"'],
    ["rgb(--1 2 3)", 'invalid red channel "--1"'],
    ["rgb(1%% 2 3)", 'invalid red channel "1%%"'],
    ["rgb(1e400 0 0)", 'invalid red channel "1e400"'],
    ["rgb(0 0 0 / 1deg)", 'invalid alpha "1deg"'],
    ["rgb(calc(1) 2 3)", 'invalid red channel "calc(1)"'],
    ["rgb(red)", "expected 3 space-separated values, got 1"],
    // CSS Color 4 legacy syntax rules
    [
      "rgb(255, 50%, 0)",
      "cannot mix numbers and percentages with comma-separated values",
    ],
    ["rgb(none, 0, 0)", '"none" is not allowed with comma-separated values'],
    ["rgba(0, 0, 0, none)", '"none" is not allowed'],
  ])("invalid %j", (input, reason) => {
    const error = expectInvalid(input);
    expect(
      error.message.startsWith(`Invalid color ${JSON.stringify(input)}: `),
    ).toBe(true);
    expect(error.message).toMatch(reason);
  });

  test.each([
    "",
    "   ",
    "rgb",
    "rgb 1 2 3",
    "rgb(1 2 3",
    "rgb1 2 3)",
    "rgb (1, 2, 3)",
    "rgb(1 2 3) x",
    "rgb(1 2 3);",
    "(1 2 3)",
    "1 2 3",
    "rgb[1 2 3]",
  ])("invalid syntax %j", (input) => {
    expectInvalid(
      input,
      `Invalid color ${JSON.stringify(input)}: expected a hex color, rgb(), hsl(), hwb(), a CSS color name or transparent`,
    );
  });

  test.each(["rgb(1 2 3))", "rgb((1 2 3)", "rgb(rgb(1 2 3))"])(
    "invalid parentheses %j",
    (input) => {
      expectInvalid(input, /^Invalid color .*: invalid (red|blue) channel/);
    },
  );

  test.each([
    ["lab(50% 40 59)", "lab"],
    ["lch(50% 40 59)", "lch"],
    ["oklab(0.5 0.1 0.1)", "oklab"],
    ["oklch(0.7 0.1 200)", "oklch"],
    ["color(srgb 1 0 0)", "color"],
    ["color-mix(in srgb, red, blue)", "color-mix"],
    ["device-cmyk(0 0 0 1)", "device-cmyk"],
    ["foo(1 2 3)", "foo"],
    ["LAB(50% 40 59)", "lab"],
  ])("unsupported function %j", (input, name) => {
    expectInvalid(
      input,
      `Invalid color ${JSON.stringify(input)}: unsupported color function ${name}()`,
    );
  });

  test("legacy, modern and rgba() syntax are equivalent", () => {
    const next = random(1);
    for (let i = 0; i < 500; i++) {
      const [r, g, b] = [0, 0, 0].map(() => Math.round(next() * 255));
      const percent = Math.round(next() * 100);
      const a = percent / 100;
      // round(percent * 255 / 100) with halves rounding up, in integer math
      const alpha = Math.floor((percent * 255 * 2 + 100) / 200);
      const expected: RGBA = [r, g, b, alpha];
      expect(parseColor(`rgb(${r}, ${g}, ${b}, ${a})`)).toEqual(expected);
      expect(parseColor(`rgba(${r},${g},${b},${percent}%)`)).toEqual(expected);
      expect(parseColor(`rgb(${r} ${g} ${b} / ${a})`)).toEqual(expected);
      expect(parseColor(`rgb(${r} ${g} ${b} / ${percent}%)`)).toEqual(expected);
      expect(parseColor(`rgb(${r} ${g} ${b})`)).toEqual([r, g, b, 255]);
      const hex = colorToHex(expected);
      expect(parseColor(`#${hex}`)).toEqual(expected);
      expect(parseColor(`#${hex.slice(0, 6)}`)).toEqual([r, g, b, 255]);
    }
  });

  test("percentages match exact math for every 0.1%", () => {
    for (let i = 0; i <= 1000; i++) {
      // round(i / 10 * 255 / 100) with halves rounding up, in integer math
      const expected = Math.floor((i * 255 * 2 + 1000) / 2000);
      expect(parseColor(`rgb(${i / 10}% 0 0 / ${i / 10}%)`)).toEqual([
        expected,
        0,
        0,
        expected,
      ]);
    }
  });
});

/**
 * Exact rational arithmetic as `[numerator, denominator]`, to compute reference conversions without floating point
 * rounding errors (values that are exactly halfway between two bytes are common with integer inputs).
 */
type Rational = [number, number];
const gcd = (a: number, b: number): number =>
  b === 0 ? Math.abs(a) : gcd(b, a % b);
function rational(numerator: number, denominator = 1): Rational {
  const sign = denominator < 0 ? -1 : 1;
  const divisor = gcd(numerator, denominator) || 1;
  return [(sign * numerator) / divisor, (sign * denominator) / divisor];
}
const add = (a: Rational, b: Rational) =>
  rational(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const sub = (a: Rational, b: Rational) => add(a, [-b[0], b[1]]);
const mul = (a: Rational, b: Rational) => rational(a[0] * b[0], a[1] * b[1]);
const lessThan = (a: Rational, b: Rational) => a[0] * b[1] < b[0] * a[1];
const ONE = rational(1);
/** Scales a fraction from 0 to 1 to a byte, rounding halves up like the CSS spec. */
const exactByte = (a: Rational) => Math.floor((a[0] * 510 + a[1]) / (2 * a[1]));

/** The CSS Color 3 HSL to RGB algorithm (a different formulation than CSS Color 4), with exact math. */
function exactHslToRgb(hue: number, s: number, l: number): Rational[] {
  const hueToRgb = (m1: Rational, m2: Rational, h: Rational) => {
    if (lessThan(h, rational(0))) h = add(h, ONE);
    if (lessThan(ONE, h)) h = sub(h, ONE);
    if (lessThan(mul(h, rational(6)), ONE)) {
      return add(m1, mul(mul(sub(m2, m1), h), rational(6)));
    }
    if (lessThan(mul(h, rational(2)), ONE)) return m2;
    if (lessThan(mul(h, rational(3)), rational(2))) {
      return add(
        m1,
        mul(mul(sub(m2, m1), sub(rational(2, 3), h)), rational(6)),
      );
    }
    return m1;
  };
  const h = rational(((hue % 360) + 360) % 360, 360);
  const saturation = rational(s, 100);
  const lightness = rational(l, 100);
  const m2 = lessThan(rational(1, 2), lightness)
    ? sub(add(lightness, saturation), mul(lightness, saturation))
    : mul(lightness, add(saturation, ONE));
  const m1 = sub(mul(lightness, rational(2)), m2);
  return [
    hueToRgb(m1, m2, add(h, rational(1, 3))),
    hueToRgb(m1, m2, h),
    hueToRgb(m1, m2, sub(h, rational(1, 3))),
  ];
}

/** The CSS Color 4 HWB to RGB algorithm with exact math. */
function exactHwbToRgb(hue: number, w: number, b: number): Rational[] {
  const white = rational(w, 100);
  const black = rational(b, 100);
  const sum = add(white, black);
  if (!lessThan(sum, ONE)) {
    const gray = mul(white, [sum[1], sum[0]]);
    return [gray, gray, gray];
  }
  return exactHslToRgb(hue, 100, 50).map((channel) =>
    add(mul(channel, sub(ONE, sum)), white),
  );
}

describe("hsl()", () => {
  test.each<[string, RGBA]>([
    ["hsl(0, 100%, 50%)", RED],
    ["hsl(60, 100%, 50%)", YELLOW],
    ["hsl(120, 100%, 50%)", LIME],
    ["hsl(180, 100%, 50%)", CYAN],
    ["hsl(240, 100%, 50%)", BLUE],
    ["hsl(300, 100%, 50%)", MAGENTA],
    ["hsl(360, 100%, 50%)", RED],
    ["hsl(0, 0%, 0%)", BLACK],
    ["hsl(0, 0%, 100%)", WHITE],
    ["hsl(0, 0%, 50%)", GRAY],
    ["hsl(123, 0%, 50%)", GRAY],
    ["hsl(210, 50%, 40%)", [51, 102, 153, 255]],
    // verified against Chrome
    ["hsl(270, 50%, 40%)", [102, 51, 153, 255]],
    ["hsl(30, 100%, 50%)", [255, 128, 0, 255]],
    ["hsl(120, 100%, 25%)", [0, 128, 0, 255]],
    ["hsl(120deg, 50%, 50%)", [64, 191, 64, 255]],
    ["hsl(120 50 50)", [64, 191, 64, 255]],
    ["hsl(1turn 50% 50%)", [191, 64, 64, 255]],
    ["hsl(100grad 50% 50%)", [128, 191, 64, 255]],
    ["hsl(1rad 50% 50%)", [191, 186, 64, 255]],
    ["hsl(0.5turn 100% 50%)", CYAN],
    ["hsl(180deg 100% 50%)", CYAN],
    // exactly halfway values round up, which naive floating point math gets wrong (Chrome agrees on these)
    ["hsl(35, 50%, 60%)", [204, 162, 102, 255]],
    ["hsl(70, 100%, 50%)", [213, 255, 0, 255]],
    ["hsl(35, 75%, 60%)", [230, 166, 77, 255]],
    // exactly halfway values where Chrome's single precision math rounds down but exact math rounds up
    ["hsl(126, 100%, 50%)", [0, 255, 26, 255]],
    ["hsl(42, 100%, 50%)", [255, 179, 0, 255]],
    // hue units
    ["hsl(90deg 100% 50%)", [128, 255, 0, 255]],
    ["hsl(100grad 100% 50%)", [128, 255, 0, 255]],
    ["hsl(0.25turn 100% 50%)", [128, 255, 0, 255]],
    [`hsl(${Math.PI / 2}rad 100% 50%)`, [128, 255, 0, 255]],
    ["hsl(90DEG 100% 50%)", [128, 255, 0, 255]],
    ["hsl(1e2grad 100% 50%)", [128, 255, 0, 255]],
    // hue wrapping
    ["hsl(-120, 100%, 50%)", BLUE],
    ["hsl(480, 100%, 50%)", LIME],
    ["hsl(720deg 100% 50%)", RED],
    ["hsl(-360 100% 50%)", RED],
    ["hsl(-0.5turn 100% 50%)", CYAN],
    ["hsl(-400grad 100% 50%)", RED],
    ["hsl(3turn 100% 50%)", RED],
    ["hsl(1000000 100% 50%)", [170, 0, 255, 255]],
    ["hsl(280 100% 50%)", [170, 0, 255, 255]],
    // clamping
    ["hsl(120, 150%, 50%)", LIME],
    ["hsl(120, -50%, 50%)", GRAY],
    ["hsl(120, 100%, 150%)", WHITE],
    ["hsl(120, 100%, -10%)", BLACK],
    ["hsl(120 200 50)", LIME],
    // none
    ["hsl(none 100% 50%)", RED],
    ["hsl(120 none 50%)", GRAY],
    ["hsl(120 100% none)", BLACK],
    // alpha
    ["hsla(120, 100%, 50%, 0.3)", [0, 255, 0, 77]],
    ["hsl(120, 100%, 50%, 0.3)", [0, 255, 0, 77]],
    ["hsla(120, 100%, 50%, 30%)", [0, 255, 0, 77]],
    ["hsl(120 100% 50% / 0.3)", [0, 255, 0, 77]],
    ["hsl(120 100% 50% / 30%)", [0, 255, 0, 77]],
    ["hsla(120 100% 50% / 0.5)", [0, 255, 0, 128]],
    ["hsla(120 100% 50%)", LIME],
    ["hsl(120 100% 50% / none)", [0, 255, 0, 0]],
    ["hsl(120 100% 50% / 2)", LIME],
    ["hsl(120 100% 50% / -2)", [0, 255, 0, 0]],
    // case and whitespace
    [" HSL( 120DEG , 100% , 50% ) ", LIME],
    ["hsl(120\n100%\n50%)", LIME],
  ])("%j", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  test.each<[string, string]>([
    [
      "hsl(120, 50, 50)",
      "saturation and lightness must be percentages with comma-separated values",
    ],
    ["hsl(120, 50%, 50)", "saturation and lightness must be percentages"],
    ["hsl(none, 50%, 50%)", '"none" is not allowed'],
    ["hsl(120%, 50%, 50%)", 'invalid hue "120%"'],
    ["hsl(120px 50% 50%)", 'invalid hue "120px"'],
    ["hsl(120 50deg 50%)", 'invalid saturation "50deg"'],
    ["hsl(120 50% 50px)", 'invalid lightness "50px"'],
    ["hsl(1e400 50% 50%)", 'invalid hue "1e400"'],
    ["hsl(1e400turn 50% 50%)", 'invalid hue "1e400turn"'],
    ["hsl(-1e400grad 50% 50%)", 'invalid hue "-1e400grad"'],
    ["hsl(120 50% 50% 0.5)", "expected 3 space-separated values, got 4"],
    ["hsl(120, 50%)", "expected 3 or 4 comma-separated values, got 2"],
    ["hsl(120 50%)", "expected 3 space-separated values, got 2"],
    ["hsl(120, 50%, 50% / 0.5)", "cannot mix"],
    ["hsl(120 50% 50% / x)", 'invalid alpha "x"'],
    ["hsl()", "expected 3 space-separated values, got 0"],
  ])("invalid %j", (input, reason) => {
    expectInvalid(input, `Invalid color ${JSON.stringify(input)}: ${reason}`);
  });

  test("huge finite hues wrap in every unit instead of overflowing", () => {
    // multiples of a whole turn are red, even when converting them to degrees would overflow to infinity
    for (const hue of [
      "1e307turn",
      "-1e307turn",
      `${400 * 2 ** 1015}grad`,
      `${-400 * 2 ** 1015}grad`,
      `${360 * 2 ** 1015}deg`,
      `${360 * 2 ** 1015}`,
    ]) {
      expect(parseColor(`hsl(${hue} 100% 50%)`)).toEqual(RED);
      expect(parseColor(`hwb(${hue} 0% 0%)`)).toEqual(RED);
    }
    // 1e306grad is 1e306 mod 400 = 208grad = 187.2deg, which still wraps exactly
    const grad = Number(BigInt(1e306) % BigInt(400));
    expect(grad).toBe(208);
    expect(parseColor("hsl(1e306grad 100% 50%)")).toEqual(
      parseColor("hsl(187.2 100% 50%)"),
    );
    expect(parseColor("hsl(5e305grad 100% 50%)")).toEqual(
      parseColor(
        `hsl(${(Number(BigInt(5e305) % BigInt(400)) * 360) / 400} 100% 50%)`,
      ),
    );
    // radians cannot be reduced exactly, but huge values must still give a color rather than an error
    for (const channel of parseColor("hsl(1e307rad 100% 50%)")) {
      expect(Number.isInteger(channel)).toBe(true);
    }
    expect(parseColor("hsl(1e307rad 0% 50%)")).toEqual(GRAY);
  });

  test("matches exact CSS Color 3 reference math for integer inputs", () => {
    const failures: string[] = [];
    const percentages = [0, 5, 10, 20, 25, 33, 40, 50, 60, 67, 75, 80, 90, 100];
    for (let hue = -30; hue <= 390; hue++) {
      for (const s of percentages) {
        for (const l of percentages) {
          const input = `hsl(${hue}, ${s}%, ${l}%)`;
          const expected = [...exactHslToRgb(hue, s, l).map(exactByte), 255];
          const actual = parseColor(input);
          if (actual.join() !== expected.join()) {
            failures.push(`${input}: ${actual} != ${expected}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  test("matches reference math within rounding for random inputs", () => {
    const next = random(2);
    for (let i = 0; i < 2000; i++) {
      const hue = next() * 720 - 360;
      const s = next() * 100;
      const l = next() * 100;
      const actual = parseColor(`hsl(${hue} ${s}% ${l}%)`);
      // floating point CSS Color 4 reference from the spec
      const h = (((hue % 360) + 360) % 360) / 30;
      const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
      const f = (n: number) => {
        const k = (n + h) % 12;
        return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      };
      [f(0), f(8), f(4)].forEach((channel, j) => {
        expect(Math.abs(actual[j] - channel * 255)).toBeLessThanOrEqual(
          0.5 + 1e-9,
        );
      });
      expect(actual[3]).toBe(255);
    }
  });

  test("legacy and modern syntax are equivalent", () => {
    const next = random(3);
    for (let i = 0; i < 300; i++) {
      const hue = Math.round(next() * 360);
      const s = Math.round(next() * 100);
      const l = Math.round(next() * 100);
      const percent = Math.round(next() * 100);
      const a = percent / 100;
      const expected = parseColor(`hsl(${hue}, ${s}%, ${l}%, ${a})`);
      expect(expected[3]).toBe(Math.floor((percent * 255 * 2 + 100) / 200));
      expect(parseColor(`hsla(${hue}deg, ${s}%, ${l}%, ${percent}%)`)).toEqual(
        expected,
      );
      expect(parseColor(`hsl(${hue} ${s}% ${l}% / ${a})`)).toEqual(expected);
      expect(parseColor(`hsl(${hue} ${s} ${l} / ${a})`)).toEqual(expected);
      expect(parseColor(`hsl(${hue + 360} ${s}% ${l}% / ${a})`)).toEqual(
        expected,
      );
    }
  });
});

describe("hwb()", () => {
  test.each<[string, RGBA]>([
    ["hwb(0 0% 0%)", RED],
    ["hwb(120 0% 0%)", LIME],
    ["hwb(240 0% 0%)", BLUE],
    // verified against Chrome
    ["hwb(120 20% 30%)", [51, 179, 51, 255]],
    ["hwb(120 20 30)", [51, 179, 51, 255]],
    ["hwb(30 0% 0%)", [255, 128, 0, 255]],
    ["hwb(120 60% 60%)", GRAY],
    // white + black >= 100% is gray
    ["hwb(0 100% 0%)", WHITE],
    ["hwb(0 0% 100%)", BLACK],
    ["hwb(0 50% 50%)", GRAY],
    ["hwb(200 70% 50%)", [149, 149, 149, 255]],
    ["hwb(200 25% 75%)", [64, 64, 64, 255]],
    ["hwb(0 150% 0%)", WHITE],
    ["hwb(0 -50% 0%)", RED],
    ["hwb(0 0% 150%)", BLACK],
    // hue units and wrapping
    ["hwb(0.25turn 0% 0%)", [128, 255, 0, 255]],
    ["hwb(100grad 0% 0%)", [128, 255, 0, 255]],
    ["hwb(-240deg 0% 0%)", LIME],
    ["hwb(480 0% 0%)", LIME],
    // none and alpha
    ["hwb(none none none)", RED],
    ["hwb(240 0% 0% / 0.5)", [0, 0, 255, 128]],
    ["hwb(240 0% 0% / 50%)", [0, 0, 255, 128]],
    ["hwb(240 0% 0% / none)", [0, 0, 255, 0]],
    [" HWB( 240DEG 0% 0% ) ", BLUE],
  ])("%j", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  test.each<[string, string]>([
    ["hwb(120, 20%, 30%)", "hwb() does not allow comma-separated values"],
    ["hwb(120, 20%, 30%, 0.5)", "hwb() does not allow comma-separated values"],
    ["hwb(120 20%)", "expected 3 space-separated values, got 2"],
    ["hwb(120 20% 30% 40%)", "expected 3 space-separated values, got 4"],
    ["hwb(120% 20% 30%)", 'invalid hue "120%"'],
    ["hwb(120 20deg 30%)", 'invalid whiteness "20deg"'],
    ["hwb(120 20% x)", 'invalid blackness "x"'],
  ])("invalid %j", (input, reason) => {
    expectInvalid(input, `Invalid color ${JSON.stringify(input)}: ${reason}`);
  });

  test("matches exact reference math for integer inputs", () => {
    const failures: string[] = [];
    const percentages = [0, 5, 10, 20, 25, 30, 33, 50, 60, 70, 75, 100];
    for (let hue = 0; hue < 360; hue++) {
      for (const w of percentages) {
        for (const b of percentages) {
          const input = `hwb(${hue} ${w}% ${b}%)`;
          const expected = [...exactHwbToRgb(hue, w, b).map(exactByte), 255];
          const actual = parseColor(input);
          if (actual.join() !== expected.join()) {
            failures.push(`${input}: ${actual} != ${expected}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

/** The 148 named colors of CSS Color Module Level 4. */
const CSS_NAMED_COLORS: { [name: string]: string } = Object.fromEntries(
  `aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4
  black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0
  chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff
  darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9
  darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000
  darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f
  darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969
  dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc
  ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080
  honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa
  lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff
  lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1
  lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899
  lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000
  mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371
  mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585
  midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080
  oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa
  palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f
  pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f
  royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee
  sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa
  springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0
  violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32`
    .trim()
    .split(/\s+/)
    .reduce<[string, string][]>(
      (entries, token, i, tokens) =>
        i % 2 === 0 ? [...entries, [token, tokens[i + 1]]] : entries,
      [],
    ),
);

describe("named colors", () => {
  test("reference list has the 148 CSS Color 4 named colors", () => {
    expect(Object.keys(CSS_NAMED_COLORS)).toHaveLength(148);
  });

  test("table in color.ts has exactly the 148 CSS Color 4 named colors", () => {
    const source = readFileSync(join(__dirname, "color.ts"), "utf8");
    const table = /const NAMED_COLORS[^=]*= {([^}]*)}/.exec(source)?.[1] ?? "";
    const entries = [...table.matchAll(/^\s*([a-z]+): 0x([0-9a-f]{6}),$/gm)];
    expect(entries).toHaveLength(148);
    expect(
      Object.fromEntries(entries.map(([, name, hex]) => [name, hex])),
    ).toEqual(CSS_NAMED_COLORS);
  });

  test.each(Object.entries(CSS_NAMED_COLORS))("%s", (name, hex) => {
    const expected: RGBA = [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      255,
    ];
    expect(parseColor(name)).toEqual(expected);
    expect(parseColor(name.toUpperCase())).toEqual(expected);
    expect(parseColor(` ${name[0].toUpperCase()}${name.slice(1)}\n`)).toEqual(
      expected,
    );
  });

  test.each<[string, RGBA]>([
    ["red", RED],
    ["Red", RED],
    ["RED", RED],
    ["lime", LIME],
    ["green", [0, 128, 0, 255]],
    ["blue", BLUE],
    ["black", BLACK],
    ["white", WHITE],
    ["gray", GRAY],
    ["grey", GRAY],
    ["GreY", GRAY],
    ["silver", [192, 192, 192, 255]],
    ["maroon", [128, 0, 0, 255]],
    ["navy", [0, 0, 128, 255]],
    ["teal", [0, 128, 128, 255]],
    ["olive", [128, 128, 0, 255]],
    ["purple", [128, 0, 128, 255]],
    ["orange", [255, 165, 0, 255]],
    ["rebeccapurple", [102, 51, 153, 255]],
    ["RebeccaPurple", [102, 51, 153, 255]],
    ["aqua", CYAN],
    ["cyan", CYAN],
    ["fuchsia", MAGENTA],
    ["magenta", MAGENTA],
    ["yellow", YELLOW],
    ["darkgray", [169, 169, 169, 255]],
    ["darkgrey", [169, 169, 169, 255]],
    ["lightgoldenrodyellow", [250, 250, 210, 255]],
    ["LightGoldenRodYellow", [250, 250, 210, 255]],
    ["mediumspringgreen", [0, 250, 154, 255]],
    ["papayawhip", [255, 239, 213, 255]],
    ["cornflowerblue", [100, 149, 237, 255]],
    ["darkslategrey", [47, 79, 79, 255]],
    ["tomato", [255, 99, 71, 255]],
  ])("%j", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  test("aliases have the same values", () => {
    expect(parseColor("aqua")).toEqual(parseColor("cyan"));
    expect(parseColor("fuchsia")).toEqual(parseColor("magenta"));
    const grays = Object.keys(CSS_NAMED_COLORS).filter((name) =>
      name.includes("gray"),
    );
    expect(grays).toHaveLength(7);
    for (const gray of grays) {
      expect(parseColor(gray.replace("gray", "grey"))).toEqual(
        parseColor(gray),
      );
    }
  });

  test.each([
    "constructor",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__proto__",
    "__defineGetter__",
    "isPrototypeOf",
    "darkyellow",
    "lightorange",
    "lightred",
    "currentcolor",
    "currentColor",
    "inherit",
    "initial",
    "none",
    "grey50",
    "red blue",
    "re d",
    "redd",
    "transparentt",
  ])("invalid %j", (input) => {
    expectInvalid(
      input,
      `Invalid color ${JSON.stringify(input)}: expected a hex color, rgb(), hsl(), hwb(), a CSS color name or transparent`,
    );
  });
});

describe("CSS whitespace and case", () => {
  // CSS whitespace is only space, tab, line feed, carriage return and form feed
  test.each<[string, RGBA]>([
    ["\fred\f", RED],
    [" \t\n\r\fred \t\n\r\f", RED],
    ["\f#ff0000\f", RED],
    ["\ftransparent\f", [0, 0, 0, 0]],
    ["rgb(\f255\f0\f0\f/\f0.5\f)", [255, 0, 0, 128]],
    ["rgb(\f255\f,\f0\f,\f0\f)", RED],
    ["hsl(0\f100%\f50%)", RED],
  ])("accepts CSS whitespace %j", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  // other Unicode spaces are not CSS whitespace, so browsers reject these
  test.each([
    "\u00a0red",
    "red\u00a0",
    "\ufeffred",
    "\u2028red",
    "\u3000red",
    "\vred",
    "red\v",
    "\u00a0#ff0000",
    "#ff0000\u00a0",
    "\u00a0transparent",
  ])("rejects non-CSS whitespace around %j", (input) => {
    expectInvalid(input, `Invalid color ${JSON.stringify(input)}: expected `);
  });

  test.each<[string, string]>([
    ["rgb(255\u00a00\u00a00)", "expected 3 space-separated values, got 1"],
    ["rgb(255\u20280\u20280)", "expected 3 space-separated values, got 1"],
    ["rgb(255\v0\v0)", "expected 3 space-separated values, got 1"],
    ["rgb(\u00a0255, 0, 0)", 'invalid red channel "\u00a0255"'],
    ["rgb(255, 0, 0\u00a0)", 'invalid blue channel "0\u00a0"'],
    ["rgb(255 0 0 /\u00a00.5)", 'invalid alpha "\u00a00.5"'],
    ["hsl(0\u3000100%\u300050%)", "expected 3 space-separated values, got 1"],
  ])("rejects non-CSS whitespace inside %j", (input, reason) => {
    expectInvalid(input, `Invalid color ${JSON.stringify(input)}: ${reason}`);
  });

  // CSS keywords are ASCII case-insensitive: the Kelvin sign (U+212A) lowercases to "k" in JavaScript but is not "K"
  test.each([
    "blac\u212a",
    "\u212ahaki",
    "dar\u212ablue",
    "pin\u212a",
    "BLAC\u212a",
  ])("rejects non-ASCII letters that lowercase to ASCII %j", (input) => {
    expectInvalid(
      input,
      `Invalid color ${JSON.stringify(input)}: expected a hex color, rgb(), hsl(), hwb(), a CSS color name or transparent`,
    );
  });

  test("long runs of whitespace are handled in linear time", () => {
    // a backtracking regex like /\s+$/ takes quadratic time on whitespace that is not at the end
    const spaces = " \t".repeat(100000);
    const started = Date.now();
    expect(parseColor(`${spaces}red${spaces}`)).toEqual(RED);
    expectInvalid(`${spaces}x${spaces}y`);
    expect(
      parseColor(`rgb(${spaces}255${spaces}0${spaces}0${spaces})`),
    ).toEqual(RED);
    expectInvalid(`rgb(255, 0, 0${spaces}x${spaces})`);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("ASCII letters are still case-insensitive everywhere", () => {
    expect(parseColor("BLACK")).toEqual(BLACK);
    expect(parseColor("KHAKI")).toEqual([240, 230, 140, 255]);
    expect(parseColor("HSL(0.5TURN 100% 50% / NONE)")).toEqual([
      0, 255, 255, 0,
    ]);
    expect(parseColor("RGB(1E2 0 0)")).toEqual([100, 0, 0, 255]);
    expect(parseColor("HWB(100GRAD 0% 0%)")).toEqual([128, 255, 0, 255]);
  });
});

describe("results", () => {
  test.each<ColorInput>([
    "red",
    "transparent",
    "#f00",
    "#ff000080",
    "rgb(255 0 0)",
    "hsl(0 100% 50%)",
    "hwb(0 0% 0%)",
    "hwb(0 50% 50%)",
    [255, 0, 0],
  ])("are new arrays that callers can mutate %j", (input) => {
    const first = parseColor(input);
    const expected = [...first];
    first.fill(7);
    first.push(9);
    expect(parseColor(input)).toEqual(expected);
    expect(parseColor(input)).not.toBe(parseColor(input));
  });

  test("hexToColor returns new arrays", () => {
    const first = hexToColor("ff000080");
    first[0] = 1;
    expect(hexToColor("ff000080")).toEqual([255, 0, 0, 128]);
  });
});

describe("transparent", () => {
  test.each(["transparent", "TRANSPARENT", " Transparent\n"])("%j", (input) => {
    expect(parseColor(input)).toEqual([0, 0, 0, 0]);
  });
});

describe("arrays", () => {
  test.each<[ColorInput, RGBA]>([
    [
      [255, 136, 0],
      [255, 136, 0, 255],
    ],
    [
      [255, 136, 0, 1],
      [255, 136, 0, 255],
    ],
    [
      [255, 136, 0, 0.5],
      [255, 136, 0, 128],
    ],
    [
      [255, 136, 0, 0.3],
      [255, 136, 0, 77],
    ],
    [
      [255, 136, 0, 0],
      [255, 136, 0, 0],
    ],
    [
      [0, 0, 0, 1 / 255],
      [0, 0, 0, 1],
    ],
    [[0, 0, 0], BLACK],
    [
      [1.4, 1.5, 254.5],
      [1, 2, 255, 255],
    ],
    [
      [0.49, 127.5, 254.49, 0.999],
      [0, 128, 254, 255],
    ],
    [
      [-10, 300, 128],
      [0, 255, 128, 255],
    ],
    [
      [-10, 300, 128, 2],
      [0, 255, 128, 255],
    ],
    [
      [0, 0, 0, -1],
      [0, 0, 0, 0],
    ],
    [
      [-0, 0, 0, -0],
      [0, 0, 0, 0],
    ],
    [
      [1e10, -1e10, 0, 1e10],
      [255, 0, 0, 255],
    ],
  ])("%j", (input, expected) => {
    const copy = [...input];
    expect(parseColor(input)).toEqual(expected);
    expect(input).toEqual(copy);
  });

  test("returns a new array", () => {
    const input: ColorInput = [1, 2, 3, 1];
    const result = parseColor(input);
    expect(result).not.toBe(input);
  });

  const circular: unknown[] = [1, 2];
  circular.push(circular);

  test.each<[string, unknown, string]>([
    ["empty", [], "[]"],
    ["1 element", [1], "[1]"],
    ["2 elements", [1, 2], "[1, 2]"],
    ["5 elements", [1, 2, 3, 0.5, 1], "[1, 2, 3, 0.5, 1]"],
    ["NaN", [NaN, 0, 0], "[NaN, 0, 0]"],
    ["Infinity", [0, Infinity, 0], "[0, Infinity, 0]"],
    ["-Infinity alpha", [0, 0, 0, -Infinity], "[0, 0, 0, -Infinity]"],
    ["NaN alpha", [0, 0, 0, NaN], "[0, 0, 0, NaN]"],
    ["string", ["1", 2, 3], '["1", 2, 3]'],
    ["string alpha", [1, 2, 3, "0.5"], '[1, 2, 3, "0.5"]'],
    ["null", [1, 2, null], "[1, 2, null]"],
    ["undefined", [1, 2, undefined], "[1, 2, undefined]"],
    ["sparse", [1, , 3], "[1, , 3]"],
    ["sparse alpha", [1, 2, 3, ,], "[1, 2, 3, ]"],
    ["nested array", [[1], 2, 3], "[[...], 2, 3]"],
    ["object", [{}, 2, 3], "[{...}, 2, 3]"],
    ["boolean", [true, 2, 3], "[true, 2, 3]"],
    ["bigint", [BigInt(1), 2, 3], "[1, 2, 3]"],
    ["circular", circular, "[1, 2, [...]]"],
  ])("invalid %s", (_name, input, description) => {
    expectInvalid(
      input,
      `Invalid color ${description}: expected a CSS color string or an [r, g, b] or [r, g, b, a] array of finite numbers`,
    );
  });

  test("typed arrays are not supported", () => {
    expectInvalid(new Uint8Array([1, 2, 3]), /^Invalid color {"0":1,"1":2/);
  });
});

describe("other inputs", () => {
  const circular: { [key: string]: unknown } = {};
  circular.self = circular;
  const throwingToJson = {
    toJSON() {
      throw new Error("toJSON failed");
    },
  };
  const throwingGetter = {
    get value() {
      throw new Error("getter failed");
    },
  };

  test.each<[string, unknown, string]>([
    ["undefined", undefined, "undefined"],
    ["null", null, "null"],
    ["number", 42, "42"],
    ["zero", 0, "0"],
    ["NaN", NaN, "NaN"],
    ["Infinity", Infinity, "Infinity"],
    ["hex number", 0xff0000, "16711680"],
    ["boolean", true, "true"],
    ["bigint", BigInt(10), "10"],
    ["symbol", Symbol("red"), "Symbol(red)"],
    ["object", { r: 255, g: 0, b: 0 }, '{"r":255,"g":0,"b":0}'],
    ["empty object", {}, "{}"],
    ["null prototype object", Object.create(null), "{}"],
    ["String object", new String("red"), '"red"'],
    ["date", new Date(0), '"1970-01-01T00:00:00.000Z"'],
    ["function", () => "red", "[object Function]"],
    ["circular object", circular, "object"],
    ["object with a throwing toJSON", throwingToJson, "object"],
    ["object with a throwing getter", throwingGetter, "object"],
  ])("invalid %s", (_name, input, description) => {
    expectInvalid(
      input,
      `Invalid color ${description}: expected a CSS color string or an [r, g, b] or [r, g, b, a] array of finite numbers`,
    );
  });

  test("long inputs are truncated in error messages", () => {
    const error = expectInvalid(`rgb(${"1 ".repeat(500)})`);
    expect(error.message).toMatch(/^Invalid color "rgb\(1 1 1 [1 ]+\.\.\.: /);
    expect(error.message.length).toBeLessThan(200);
    const arrayError = expectInvalid(new Array(1000).fill(1));
    expect(arrayError.message.length).toBeLessThan(250);
  });

  test("describing huge arrays only reads the items that fit in the message", () => {
    // without a bound this walks all 4 billion indexes (about a minute) and then overflows the string length
    const huge = new Array(2 ** 32 - 1);
    huge[0] = 1;
    huge[2] = "x";
    const started = Date.now();
    const error = expectInvalid(huge);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(error.message).toMatch(
      /^Invalid color \[1, , "x", , , , [, ]+\.\.\.: expected/,
    );
  });

  test("describing an array reads at most the first 100 items", () => {
    let reads = 0;
    const counting = new Proxy(new Array(100000).fill(5), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(expectInvalid(counting).message).toMatch(
      /^Invalid color \[5, 5, 5, /,
    );
    expect(reads).toBeLessThanOrEqual(200);
  });

  test("descriptions of arrays longer than the bound are unchanged", () => {
    const items = Array.from({ length: 150 }, (_, i) => i);
    const full = `[${items.join(", ")}]`;
    expect(expectInvalid(items).message).toBe(
      `Invalid color ${full.slice(0, 97)}...: expected a CSS color string or an [r, g, b] or [r, g, b, a] array of finite numbers`,
    );
    const holes = new Array(150);
    expect(expectInvalid(holes).message).toMatch(
      /^Invalid color \[(, ){48}\.\.\.: /,
    );
  });
});

describe("random strings", () => {
  test("always return integer bytes or throw an Invalid color error", () => {
    const next = random(4);
    const pick = <T>(values: T[]): T =>
      values[Math.floor(next() * values.length)];
    const number = () =>
      pick([
        () => String(Math.round(next() * 600 - 150)),
        () => (next() * 600 - 150).toFixed(Math.floor(next() * 4)),
        () => `${(next() * 10).toFixed(1)}e${Math.floor(next() * 5 - 2)}`,
        () => "none",
        () => "",
        () => "x",
      ])();
    const unit = () => pick(["", "", "%", "deg", "turn", "grad", "rad", "px"]);
    const component = () => `${number()}${unit()}`;
    for (let i = 0; i < 5000; i++) {
      const name = pick(["rgb", "rgba", "hsl", "hsla", "hwb", "lab"]);
      const separator = pick([" ", ", ", ","]);
      const count = pick([2, 3, 3, 3, 4]);
      const parts = Array.from({ length: count }, component);
      const alpha = pick(["", "", ` / ${component()}`, `, ${component()}`]);
      const input = `${name}(${parts.join(separator)}${alpha})`;
      let result: RGBA | undefined;
      try {
        result = parseColor(input);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(
          `Invalid color ${JSON.stringify(input)}: `,
        );
        continue;
      }
      expect(result).toHaveLength(4);
      for (const channel of result) {
        expect(Number.isInteger(channel)).toBe(true);
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
  });
});

describe("colorToHex", () => {
  test.each<[RGBA, string]>([
    [[0, 0, 0, 0], "00000000"],
    [[255, 255, 255, 255], "ffffffff"],
    [[1, 2, 3, 4], "01020304"],
    [[10, 11, 12, 13], "0a0b0c0d"],
    [[15, 16, 17, 18], "0f101112"],
    [[255, 136, 0, 255], "ff8800ff"],
    [[171, 205, 239, 1], "abcdef01"],
    // rounding and clamping
    [[-5, 300, 127.5, 0.4], "00ff8000"],
    [[254.5, 254.49, 0.5, 0.49], "fffe0100"],
    [[-Infinity, Infinity, 1e10, -1e10], "00ffff00"],
    [[NaN, NaN, NaN, NaN], "00000000"],
  ])("%j", (color, expected) => {
    expect(colorToHex(color)).toBe(expected);
  });

  test("encodes parsed colors", () => {
    expect(colorToHex(parseColor("#ABCDEF80"))).toBe("abcdef80");
    expect(colorToHex(parseColor("rgb(255 136 0 / 50%)"))).toBe("ff880080");
    expect(colorToHex(parseColor("transparent"))).toBe("00000000");
  });
});

describe("hexToColor", () => {
  test.each<[string, RGBA]>([
    ["00000000", [0, 0, 0, 0]],
    ["ffffffff", [255, 255, 255, 255]],
    ["ff8800ff", [255, 136, 0, 255]],
    ["FF8800FF", [255, 136, 0, 255]],
    ["0a0B0c0D", [10, 11, 12, 13]],
  ])("%j", (hex, expected) => {
    expect(hexToColor(hex)).toEqual(expected);
  });

  test("round trips random colors", () => {
    const next = random(5);
    for (let i = 0; i < 1000; i++) {
      const color: RGBA = [0, 0, 0, 0].map(() =>
        Math.floor(next() * 256),
      ) as RGBA;
      const hex = colorToHex(color);
      expect(hex).toMatch(/^[0-9a-f]{8}$/);
      expect(hexToColor(hex)).toEqual(color);
      expect(parseColor(`#${hex}`)).toEqual(color);
    }
  });

  test("round trips every byte value", () => {
    for (let i = 0; i < 256; i++) {
      const color: RGBA = [i, 255 - i, (i * 7) % 256, i];
      expect(hexToColor(colorToHex(color))).toEqual(color);
    }
  });

  test.each([
    "",
    "f",
    "fff",
    "ffff",
    "ff8800",
    "ff8800f",
    "ff8800fff",
    "ff8800ffff",
    "#ff8800ff",
    "#ff8800f",
    "ff8800fg",
    "gggggggg",
    " ff8800ff",
    "ff8800ff ",
    "ff8800ff\n",
    "ff 8800ff",
    "0xff8800",
    "-1234567",
    "+1234567",
  ])("invalid %j", (hex) => {
    expect(() => hexToColor(hex)).toThrow(
      `Invalid color ${JSON.stringify(hex)}: expected 8 hex digits rrggbbaa`,
    );
  });

  test.each<[string, unknown]>([
    ["number", 12345678],
    ["undefined", undefined],
    ["null", null],
    ["array", ["ff8800ff"]],
  ])("invalid %s", (_name, input) => {
    expect(() => hexToColor(input as string)).toThrow(
      /^Invalid color .*: expected 8 hex digits rrggbbaa$/,
    );
  });
});
