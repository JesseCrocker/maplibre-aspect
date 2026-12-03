import {
  buildColorLut,
  colorForAspect,
  colorSchemes,
  DEFAULT_COLOR_SCHEME,
  LUT_BINS,
  normalizeColorScheme,
} from "./color-scheme";
import type {
  AspectColorScheme,
  NormalizedColorScheme,
  NormalizedRampColorScheme,
  RGBA,
} from "./types";

const RED: RGBA = [255, 0, 0, 255];
const YELLOW: RGBA = [255, 255, 0, 255];
const GREEN: RGBA = [0, 255, 0, 255];
const CYAN: RGBA = [0, 255, 255, 255];
const BLUE: RGBA = [0, 0, 255, 255];
const MAGENTA: RGBA = [255, 0, 255, 255];
const BLACK: RGBA = [0, 0, 0, 255];
const WHITE: RGBA = [255, 255, 255, 255];
const TRANSPARENT: RGBA = [0, 0, 0, 0];

/** Normalizes a scheme, bypassing the static types to test runtime validation of untyped input. */
const normalize = (scheme: unknown) =>
  normalizeColorScheme(scheme as AspectColorScheme);

const ramp = (scheme: unknown) =>
  normalize(scheme) as NormalizedRampColorScheme;

const values = (scheme: NormalizedColorScheme) =>
  (scheme as NormalizedRampColorScheme).stops.map((stop) => stop.value);

describe("presets", () => {
  test("default is eight directions", () => {
    expect(DEFAULT_COLOR_SCHEME).toBe(colorSchemes.eightDirections);
  });

  test.each(Object.keys(colorSchemes))("%s normalizes", (name) => {
    const scheme = colorSchemes[name as keyof typeof colorSchemes];
    expect(() => normalizeColorScheme(scheme)).not.toThrow();
  });

  test("eight directions", () => {
    const scheme = normalizeColorScheme(colorSchemes.eightDirections);
    expect(scheme).toEqual({
      type: "discrete",
      ranges: [
        { min: 337.5, max: 22.5, color: RED },
        { min: 22.5, max: 67.5, color: [255, 166, 0, 255] },
        { min: 67.5, max: 112.5, color: YELLOW },
        { min: 112.5, max: 157.5, color: GREEN },
        { min: 157.5, max: 202.5, color: CYAN },
        { min: 202.5, max: 247.5, color: [0, 166, 255, 255] },
        { min: 247.5, max: 292.5, color: BLUE },
        { min: 292.5, max: 337.5, color: MAGENTA },
      ],
    });
    const expected: [number, RGBA][] = [
      [0, RED],
      [22.4, RED],
      [22.5, [255, 166, 0, 255]],
      [45, [255, 166, 0, 255]],
      [90, YELLOW],
      [135, GREEN],
      [180, CYAN],
      [225, [0, 166, 255, 255]],
      [270, BLUE],
      [315, MAGENTA],
      [337.4, MAGENTA],
      [337.5, RED],
      [359.99, RED],
    ];
    for (const [aspect, color] of expected) {
      expect([aspect, colorForAspect(scheme, aspect)]).toEqual([aspect, color]);
    }
  });

  test("eight directions covers the whole circle", () => {
    const lut = buildColorLut(normalizeColorScheme(DEFAULT_COLOR_SCHEME));
    for (let i = 0; i < LUT_BINS; i++) {
      expect(lut[i * 4 + 3]).toBe(255);
    }
  });

  test("four directions", () => {
    const scheme = normalizeColorScheme(colorSchemes.fourDirections);
    expect(colorForAspect(scheme, 0)).toEqual([0x1f, 0x78, 0xb4, 255]);
    expect(colorForAspect(scheme, 315)).toEqual([0x1f, 0x78, 0xb4, 255]);
    expect(colorForAspect(scheme, 44.9)).toEqual([0x1f, 0x78, 0xb4, 255]);
    expect(colorForAspect(scheme, 45)).toEqual([0x33, 0xa0, 0x2c, 255]);
    expect(colorForAspect(scheme, 90)).toEqual([0x33, 0xa0, 0x2c, 255]);
    expect(colorForAspect(scheme, 180)).toEqual([0xe3, 0x1a, 0x1c, 255]);
    expect(colorForAspect(scheme, 270)).toEqual([0xff, 0x7f, 0x00, 255]);
    expect(colorForAspect(scheme, 314.9)).toEqual([0xff, 0x7f, 0x00, 255]);
  });

  test("hue wheel", () => {
    const scheme = normalizeColorScheme(colorSchemes.hueWheel);
    expect(values(scheme)).toEqual([0, 60, 120, 180, 240, 300, 360]);
    expect(colorForAspect(scheme, 0)).toEqual(RED);
    expect(colorForAspect(scheme, 30)).toEqual([255, 128, 0, 255]);
    expect(colorForAspect(scheme, 60)).toEqual(YELLOW);
    expect(colorForAspect(scheme, 90)).toEqual([128, 255, 0, 255]);
    expect(colorForAspect(scheme, 120)).toEqual(GREEN);
    expect(colorForAspect(scheme, 180)).toEqual(CYAN);
    expect(colorForAspect(scheme, 240)).toEqual(BLUE);
    expect(colorForAspect(scheme, 300)).toEqual(MAGENTA);
    expect(colorForAspect(scheme, 330)).toEqual([255, 0, 128, 255]);
    expect(colorForAspect(scheme, 360)).toEqual(RED);
    // seamless across north
    expect(colorForAspect(scheme, 359.9)).toEqual([255, 0, 0, 255]);
    expect(colorForAspect(scheme, 0.1)).toEqual([255, 0, 0, 255]);
  });
});

describe("validation", () => {
  const invalid = (scheme: unknown, message: string | RegExp) =>
    expect(() => normalize(scheme)).toThrow(message);

  test("not an object", () => {
    for (const scheme of [undefined, null, 1, "discrete", [], true]) {
      invalid(
        scheme,
        /^Invalid aspect color scheme: expected an object with type "discrete" or "ramp"/,
      );
    }
    invalid(
      () => colorSchemes.hueWheel,
      'Invalid aspect color scheme: expected an object with type "discrete" or "ramp", got a function',
    );
  });

  test("bad type", () => {
    invalid(
      { ranges: [] },
      'Invalid aspect color scheme: type: expected "discrete" or "ramp", got undefined',
    );
    invalid(
      { type: "gradient", colors: ["red", "blue"] },
      'Invalid aspect color scheme: type: expected "discrete" or "ramp", got "gradient"',
    );
  });

  describe("unknown keys", () => {
    const range = { min: 0, max: 90, color: "red" };
    const DISCRETE = 'for a "discrete" scheme, expected "type" and "ranges"';
    const RAMP =
      'for a "ramp" scheme, expected "type" and either "stops", or "colors" with an optional "range"';

    test("ramp", () => {
      // ranges instead of range would silently fall back to the default [0, 360]
      invalid(
        { type: "ramp", colors: ["red", "blue"], ranges: [270, 90] },
        `Invalid aspect color scheme: unknown key "ranges" ${RAMP} (did you mean "range"? "ranges" is for "discrete" schemes)`,
      );
      // reported before the missing stops or colors that the misspelled key explains
      invalid(
        { type: "ramp", ranges: [range] },
        `Invalid aspect color scheme: unknown key "ranges" ${RAMP} (did you mean "range"? "ranges" is for "discrete" schemes)`,
      );
      invalid(
        { type: "ramp", stop: [[0, "red"]] },
        `Invalid aspect color scheme: unknown key "stop" ${RAMP}`,
      );
      invalid(
        { type: "ramp", stops: [[0, "red"]], extra: null },
        `Invalid aspect color scheme: unknown key "extra" ${RAMP}`,
      );
    });

    test("discrete", () => {
      invalid(
        { type: "discrete", ranges: [range], range: [0, 90] },
        `Invalid aspect color scheme: unknown key "range" ${DISCRETE} (did you mean "ranges"?)`,
      );
      invalid(
        { type: "discrete", range: [range] },
        `Invalid aspect color scheme: unknown key "range" ${DISCRETE} (did you mean "ranges"?)`,
      );
      invalid(
        { type: "discrete", ranges: [range], stops: [[0, "red"]] },
        `Invalid aspect color scheme: unknown key "stops" ${DISCRETE} ("stops" is for "ramp" schemes)`,
      );
      invalid(
        { type: "discrete", ranges: [range], colors: ["red", "blue"] },
        `Invalid aspect color scheme: unknown key "colors" ${DISCRETE} ("colors" is for "ramp" schemes)`,
      );
      invalid(
        { type: "discrete", ranges: [range], extra: false },
        `Invalid aspect color scheme: unknown key "extra" ${DISCRETE}`,
      );
      // keys that are names of Object.prototype members get no hint
      invalid(
        { type: "discrete", ranges: [range], constructor: 1 },
        `Invalid aspect color scheme: unknown key "constructor" ${DISCRETE}`,
      );
    });

    test("unknown keys that are undefined count as not set", () => {
      expect(
        normalize({ type: "ramp", colors: ["red", "blue"], ranges: undefined }),
      ).toEqual(normalize({ type: "ramp", colors: ["red", "blue"] }));
      expect(
        normalize({ type: "discrete", ranges: [range], range: undefined }),
      ).toEqual(normalize({ type: "discrete", ranges: [range] }));
    });

    test("extra fields of ranges and stops are allowed", () => {
      expect(
        normalize({
          type: "discrete",
          ranges: [{ ...range, label: "north-east" }],
        }),
      ).toEqual(normalize({ type: "discrete", ranges: [range] }));
    });

    test("presets tweaked by spreading them are allowed", () => {
      expect(() =>
        normalize({
          ...colorSchemes.eightDirections,
          ranges: colorSchemes.eightDirections.ranges.slice(0, 4),
        }),
      ).not.toThrow();
      expect(() =>
        normalize({ ...colorSchemes.hueWheel, range: [270, 90] }),
      ).not.toThrow();
      expect(() =>
        normalize({
          ...colorSchemes.hueWheel,
          colors: undefined,
          range: undefined,
          stops: [[0, "red"]],
        }),
      ).not.toThrow();
    });
  });

  describe("discrete", () => {
    const range = { min: 0, max: 90, color: "red" };

    test("ranges", () => {
      for (const ranges of [undefined, [], "nope", {}, 3]) {
        invalid(
          { type: "discrete", ranges },
          /^Invalid aspect color scheme: ranges: expected a non-empty array of \{min, max, color\} ranges, got /,
        );
      }
    });

    test("range is not an object", () => {
      invalid(
        { type: "discrete", ranges: [range, null] },
        "Invalid aspect color scheme: ranges[1]: expected an object {min, max, color}, got null",
      );
      invalid(
        { type: "discrete", ranges: [[0, 90, "red"]] },
        'Invalid aspect color scheme: ranges[0]: expected an object {min, max, color}, got [0, 90, "red"]',
      );
      const sparse = [range, range, range];
      delete sparse[1];
      invalid({ type: "discrete", ranges: sparse }, /ranges\[1\]/);
    });

    test.each(["min", "max"])("bad %s", (key) => {
      for (const value of [
        undefined,
        "10",
        NaN,
        Infinity,
        -Infinity,
        -0.001,
        360.001,
      ]) {
        invalid(
          { type: "discrete", ranges: [range, { ...range, [key]: value }] },
          `Invalid aspect color scheme: ranges[1].${key}: expected a number from 0 to 360, got ${typeof value === "string" ? `"${value}"` : value}`,
        );
      }
    });

    test("min equals max", () => {
      invalid(
        { type: "discrete", ranges: [{ min: 90, max: 90, color: "red" }] },
        "Invalid aspect color scheme: ranges[0]: min and max must be different, got 90 for both",
      );
    });

    test("bad color", () => {
      invalid(
        {
          type: "discrete",
          ranges: [range, range, { ...range, color: "nope" }],
        },
        'Invalid aspect color scheme: ranges[2].color: Invalid color "nope"',
      );
      invalid(
        { type: "discrete", ranges: [{ min: 0, max: 90 }] },
        /^Invalid aspect color scheme: ranges\[0\]\.color: Invalid color /,
      );
    });

    test("accepts the edges of the circle", () => {
      expect(
        normalize({
          type: "discrete",
          ranges: [
            { min: 0, max: 360, color: "red" },
            { min: 360, max: 0, color: "blue" },
            { min: -0, max: 10, color: "blue" },
          ],
        }),
      ).toEqual({
        type: "discrete",
        ranges: [
          { min: 0, max: 360, color: RED },
          { min: 360, max: 0, color: BLUE },
          { min: 0, max: 10, color: BLUE },
        ],
      });
    });
  });

  describe("ramp", () => {
    test("needs exactly one of stops or colors", () => {
      invalid(
        { type: "ramp" },
        'Invalid aspect color scheme: a ramp needs either "stops" or "colors"',
      );
      invalid(
        { type: "ramp", stops: undefined, colors: undefined },
        'Invalid aspect color scheme: a ramp needs either "stops" or "colors"',
      );
      invalid(
        { type: "ramp", stops: [[0, "red"]], colors: ["red", "blue"] },
        'Invalid aspect color scheme: a ramp needs either "stops" or "colors", not both',
      );
    });

    test("range is only allowed with colors", () => {
      invalid(
        { type: "ramp", stops: [[0, "red"]], range: [0, 360] },
        'Invalid aspect color scheme: range: only allowed with "colors", not with "stops", got [0, 360]',
      );
    });

    test("stops is not a non-empty array", () => {
      for (const stops of [[], "red", { 0: "red" }, 5, null]) {
        invalid(
          { type: "ramp", stops },
          /^Invalid aspect color scheme: stops: expected a non-empty array of \[aspect, color\] stops, got /,
        );
      }
    });

    test("stop is not a pair", () => {
      for (const stop of [
        [0],
        [0, "red", "blue"],
        { value: 0, color: "red" },
        "red",
        undefined,
      ]) {
        invalid(
          { type: "ramp", stops: [[0, "red"], stop] },
          /^Invalid aspect color scheme: stops\[1\]: expected an \[aspect, color\] pair, got /,
        );
      }
    });

    test("a normalized ramp passed by mistake says so", () => {
      const normalized = normalizeColorScheme(colorSchemes.hueWheel);
      invalid(
        normalized,
        'Invalid aspect color scheme: stops[0]: expected an [aspect, color] pair, got {"value":0,"color":[255,0,0,255]} (stops of a normalized scheme are {value, color} objects, pass the scheme it was normalized from instead)',
      );
    });

    test("stop value is not a finite number", () => {
      for (const [value, text] of [
        [NaN, "NaN"],
        [Infinity, "Infinity"],
        ["10", '"10"'],
        [null, "null"],
      ]) {
        invalid(
          {
            type: "ramp",
            stops: [
              [0, "red"],
              [value, "blue"],
            ],
          },
          `Invalid aspect color scheme: stops[1][0]: expected a finite number, got ${text}`,
        );
      }
    });

    test("stop color is invalid", () => {
      invalid(
        {
          type: "ramp",
          stops: [
            [0, "red"],
            [10, "#12345"],
          ],
        },
        /^Invalid aspect color scheme: stops\[1\]\[1\]: Invalid color "#12345"/,
      );
    });

    test("stops span more than 360 degrees", () => {
      invalid(
        {
          type: "ramp",
          stops: [
            [0, "red"],
            [360.001, "blue"],
          ],
        },
        "Invalid aspect color scheme: stops: must span at most 360 degrees, got 0 to 360.001",
      );
      invalid(
        {
          type: "ramp",
          stops: [
            [100, "red"],
            [-200, "blue"],
            [170, "lime"],
          ],
        },
        "Invalid aspect color scheme: stops: must span at most 360 degrees, got -200 to 170",
      );
      expect(() =>
        normalize({
          type: "ramp",
          stops: [
            [-0.1, "red"],
            [359.9, "blue"],
          ],
        }),
      ).not.toThrow();
      expect(() =>
        normalize({
          type: "ramp",
          stops: [
            [1000, "red"],
            [1360, "blue"],
          ],
        }),
      ).not.toThrow();
    });

    test("colors is not an array of at least 2 colors", () => {
      for (const colors of [[], ["red"], "red", null, { 0: "red" }]) {
        invalid(
          { type: "ramp", colors },
          /^Invalid aspect color scheme: colors: expected an array of at least 2 colors, got /,
        );
      }
    });

    test("color is invalid", () => {
      invalid(
        { type: "ramp", colors: ["red", "blue", [1, 2]] },
        /^Invalid aspect color scheme: colors\[2\]: Invalid color /,
      );
    });

    test("range is not 2 finite numbers", () => {
      for (const [range, text] of [
        [[0], "[0]"],
        [[0, 90, 180], "[0, 90, 180]"],
        [[0, NaN], "[0, NaN]"],
        [[-Infinity, 0], "[-Infinity, 0]"],
        [["0", "90"], '["0", "90"]'],
        [{ start: 0, end: 90 }, '{"start":0,"end":90}'],
        [null, "null"],
      ]) {
        invalid(
          { type: "ramp", colors: ["red", "blue"], range },
          `Invalid aspect color scheme: range: expected [start, end] with finite numbers, got ${text}`,
        );
      }
    });

    test("range start equals end", () => {
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: [90, 90] },
        "Invalid aspect color scheme: range: start and end must be different, got [90, 90]",
      );
    });

    test("range spans more than 360 degrees", () => {
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: [0, 360.5] },
        "Invalid aspect color scheme: range: must span at most 360 degrees, got [0, 360.5]",
      );
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: [-90, 300] },
        "Invalid aspect color scheme: range: must span at most 360 degrees, got [-90, 300]",
      );
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: [720, 0] },
        "Invalid aspect color scheme: range: start must be less than end + 360 when the range wraps through north, got [720, 0]",
      );
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: [360.0001, 0] },
        "Invalid aspect color scheme: range: start must be less than end + 360 when the range wraps through north, got [360.0001, 0]",
      );
    });

    test("range wrapping through north from an aspect back to the same aspect", () => {
      // these would put every color at one aspect, so the middle colors would never be drawn
      for (const range of [
        [360, 0],
        [0, -360],
        [90, -270],
        [370, 10],
        [360.1, 0.1],
        // end + 360 rounds to just below and just above start
        [-157.354, -517.354],
        [-405.185, -765.185],
      ]) {
        invalid(
          { type: "ramp", colors: ["red", "lime", "blue"], range },
          `Invalid aspect color scheme: range: start and end must be different modulo 360 when the range wraps through north (for the whole circle, put the smaller number first, like [0, 360], and reverse "colors" to go counter-clockwise), got [${range[0]}, ${range[1]}]`,
        );
      }
      // the whole circle, with the smaller number first
      for (const range of [
        [0, 360],
        [360, 720],
        [-360, 0],
      ]) {
        expect(
          values(
            ramp({ type: "ramp", colors: ["red", "lime", "blue"], range }),
          ),
        ).toEqual([0, 180, 360]);
      }
      expect(
        values(
          ramp({
            type: "ramp",
            colors: ["red", "lime", "blue"],
            range: [10, 370],
          }),
        ),
      ).toEqual([10, 190, 370]);
    });

    test("messages describe circular and long values safely", () => {
      const circular: { [key: string]: unknown } = {};
      circular.self = circular;
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: circular },
        "Invalid aspect color scheme: range: expected [start, end] with finite numbers, got [object Object]",
      );
      expect(() =>
        normalize({
          type: "ramp",
          colors: ["red", "blue"],
          range: new Array(100).fill(1),
        }),
      ).toThrow(/got \[1, 1, .*\.\.\.$/);
      // an object without a prototype has no toString(), and a circular one cannot be JSON stringified either
      const bare = Object.create(null) as { [key: string]: unknown };
      bare.self = bare;
      invalid(
        { type: "ramp", colors: ["red", "blue"], range: bare },
        "Invalid aspect color scheme: range: expected [start, end] with finite numbers, got [object Object]",
      );
      invalid(
        { type: "discrete", ranges: bare },
        "Invalid aspect color scheme: ranges: expected a non-empty array of {min, max, color} ranges, got [object Object]",
      );
    });
  });
});

describe("normalization", () => {
  test("input is not mutated and output shares nothing with it", () => {
    const schemes: unknown[] = [
      ...Object.values(colorSchemes),
      {
        type: "ramp",
        stops: [
          [300, "blue"],
          [-10, [10, 20, 30, 0.5]],
          [200, "red"],
        ],
      },
      { type: "ramp", colors: [[1, 2, 3], "red"], range: [300, 100] },
      {
        type: "discrete",
        ranges: [{ min: 0, max: 90, color: [10, 20, 30] }],
      },
    ];
    for (const scheme of schemes) {
      const copy = structuredClone(scheme);
      const normalized = normalize(scheme);
      expect(scheme).toEqual(copy);
      // mutating the output does not change the input either
      if (normalized.type === "discrete") {
        normalized.ranges.forEach((range) => range.color.fill(7));
        normalized.ranges.reverse();
      } else {
        normalized.stops.forEach((stop) => stop.color.fill(7));
        normalized.stops.reverse();
      }
      expect(scheme).toEqual(copy);
    }
  });

  test("discrete keeps order and drops extra fields of ranges", () => {
    expect(
      normalize({
        type: "discrete",
        ranges: [
          { min: 90, max: 180, color: "blue", label: "east" },
          { min: 0, max: 90, color: "red" },
        ],
      }),
    ).toEqual({
      type: "discrete",
      ranges: [
        { min: 90, max: 180, color: BLUE },
        { min: 0, max: 90, color: RED },
      ],
    });
  });

  test("stops are sorted stably", () => {
    const scheme = ramp({
      type: "ramp",
      stops: [
        [180, "red"],
        [90, "blue"],
        [180, "lime"],
        [0, "white"],
        [90, "black"],
      ],
    });
    expect(scheme.stops).toEqual([
      { value: 0, color: WHITE },
      { value: 90, color: BLUE },
      { value: 90, color: BLACK },
      { value: 180, color: RED },
      { value: 180, color: GREEN },
    ]);
  });

  test("stops are shifted so the first is in the first turn", () => {
    expect(
      values(
        ramp({
          type: "ramp",
          stops: [
            [-90, "red"],
            [90, "blue"],
          ],
        }),
      ),
    ).toEqual([270, 450]);
    expect(
      values(
        ramp({
          type: "ramp",
          stops: [
            [370, "red"],
            [400, "blue"],
          ],
        }),
      ),
    ).toEqual([10, 40]);
    expect(
      values(
        ramp({
          type: "ramp",
          stops: [
            [-720, "red"],
            [-360, "blue"],
          ],
        }),
      ),
    ).toEqual([0, 360]);
    expect(
      values(
        ramp({
          type: "ramp",
          stops: [
            [360, "red"],
            [720, "blue"],
          ],
        }),
      ),
    ).toEqual([0, 360]);
    expect(values(ramp({ type: "ramp", stops: [[-0, "red"]] }))).toEqual([0]);
    expect(
      Object.is(values(ramp({ type: "ramp", stops: [[-0, "red"]] }))[0], 0),
    ).toBe(true);
    // a value just below a whole turn that would round to 360 when shifted
    const tiny = values(
      ramp({
        type: "ramp",
        stops: [
          [-1e-14, "red"],
          [100, "blue"],
        ],
      }),
    );
    expect(tiny[0]).toBe(0);
    expect(tiny[1]).toBeCloseTo(100, 10);
  });

  test("colors are spread evenly across the range", () => {
    expect(values(ramp({ type: "ramp", colors: ["red", "blue"] }))).toEqual([
      0, 360,
    ]);
    expect(
      values(
        ramp({
          type: "ramp",
          colors: ["red", "lime", "blue"],
          range: [90, 270],
        }),
      ),
    ).toEqual([90, 180, 270]);
    // wraps through north
    expect(
      values(
        ramp({
          type: "ramp",
          colors: ["red", "lime", "blue"],
          range: [270, 90],
        }),
      ),
    ).toEqual([270, 360, 450]);
    // shifted into the first turn
    expect(
      values(ramp({ type: "ramp", colors: ["red", "blue"], range: [-90, 90] })),
    ).toEqual([270, 450]);
    expect(
      values(
        ramp({ type: "ramp", colors: ["red", "blue"], range: [450, 500] }),
      ),
    ).toEqual([90, 140]);
    // the last stop is exactly the end of the range
    const thirds = values(
      ramp({
        type: "ramp",
        colors: ["red", "lime", "blue", "white"],
        range: [0.1, 0.4],
      }),
    );
    expect(thirds[0]).toBe(0.1);
    expect(thirds[1]).toBeCloseTo(0.2, 12);
    expect(thirds[2]).toBeCloseTo(0.3, 12);
    expect(thirds[3]).toBe(0.4);
  });

  test("normalizing a normalized scheme again gives the same result", () => {
    const schemes: unknown[] = [
      ...Object.values(colorSchemes),
      {
        type: "ramp",
        stops: [
          [-0.1, "red"],
          [359.9, "blue"],
        ],
      },
      { type: "ramp", colors: ["red", "blue", "lime"], range: [0.3, 360.3] },
      { type: "ramp", colors: ["red", "blue", "lime"], range: [350.7, 350.6] },
    ];
    for (const scheme of schemes) {
      const normalized = normalize(scheme);
      const again =
        normalized.type === "discrete"
          ? normalize({
              type: "discrete",
              ranges: normalized.ranges.map(({ min, max, color }) => ({
                min,
                max,
                color: [color[0], color[1], color[2], color[3] / 255],
              })),
            })
          : normalize({
              type: "ramp",
              stops: normalized.stops.map(({ value, color }) => [
                value,
                [color[0], color[1], color[2], color[3] / 255],
              ]),
            });
      expect(again).toEqual(normalized);
    }
  });

  test("colors ranges at the edge of the span limit normalize again as stops", () => {
    // Shifting stops into the first turn rounds, which can push a span just under the limit just over it, so
    // the limit is checked after shifting: a scheme that normalizes always normalizes again from its stops (which
    // is what decoding a tile URL does), and the stops never span more than the limit.
    const view = new DataView(new ArrayBuffer(8));
    /** The next floating point number towards negative infinity. */
    const nextDown = (x: number) => {
      view.setFloat64(0, x);
      const bits = view.getBigUint64(0);
      view.setBigUint64(0, x > 0 ? bits - BigInt(1) : bits + BigInt(1));
      return view.getFloat64(0);
    };
    let accepted = 0;
    let rejected = 0;
    for (const start of [-0.3, -100.1, -0.1, 0.3, 10.7, 359.9, -720.9]) {
      // every floating point number from just above to just below the limit
      let end = start + 360 + 1e-9 + 1e-13 * 100;
      for (let i = 0; i < 400; i++) {
        end = nextDown(end);
        let normalized: NormalizedRampColorScheme;
        try {
          normalized = ramp({
            type: "ramp",
            colors: ["red", "blue"],
            range: [start, end],
          });
        } catch (error) {
          expect((error as Error).message).toMatch(
            /^Invalid aspect color scheme: range: must span at most 360 degrees, got /,
          );
          rejected++;
          continue;
        }
        accepted++;
        const [first, last] = values(normalized);
        expect(last - first).toBeLessThanOrEqual(360 + 1e-9);
        const again = ramp({
          type: "ramp",
          stops: normalized.stops.map(({ value, color }) => [
            value,
            [color[0], color[1], color[2], color[3] / 255],
          ]),
        });
        expect(again).toEqual(normalized);
      }
    }
    // the loop really crosses the limit
    expect(accepted).toBeGreaterThan(100);
    expect(rejected).toBeGreaterThan(100);
  });

  test("presets are not frozen, so they can be tweaked", () => {
    for (const scheme of Object.values(colorSchemes)) {
      expect(Object.isFrozen(scheme)).toBe(false);
    }
    expect(Object.isFrozen(colorSchemes.eightDirections.ranges)).toBe(false);
    expect(Object.isFrozen(colorSchemes.eightDirections.ranges[0])).toBe(false);
    expect(Object.isFrozen(colorSchemes.hueWheel.colors)).toBe(false);
  });
});

describe("colorForAspect", () => {
  describe("discrete", () => {
    test("wraps around north", () => {
      const scheme = normalize({
        type: "discrete",
        ranges: [{ min: 300, max: 60, color: "red" }],
      });
      expect(colorForAspect(scheme, 300)).toEqual(RED);
      expect(colorForAspect(scheme, 359.999)).toEqual(RED);
      expect(colorForAspect(scheme, 0)).toEqual(RED);
      expect(colorForAspect(scheme, 59.999)).toEqual(RED);
      expect(colorForAspect(scheme, 60)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 299.999)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 180)).toEqual(TRANSPARENT);
    });

    test("min is inclusive and max is exclusive", () => {
      const scheme = normalize({
        type: "discrete",
        ranges: [{ min: 90, max: 180, color: "red" }],
      });
      expect(colorForAspect(scheme, 89.9999)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 90)).toEqual(RED);
      expect(colorForAspect(scheme, 179.9999)).toEqual(RED);
      expect(colorForAspect(scheme, 180)).toEqual(TRANSPARENT);
    });

    test("ranges touching 0 and 360", () => {
      const full = normalize({
        type: "discrete",
        ranges: [{ min: 0, max: 360, color: "red" }],
      });
      for (const aspect of [0, 0.001, 180, 359.999, 360]) {
        expect(colorForAspect(full, aspect)).toEqual(RED);
      }
      const fromNorth = normalize({
        type: "discrete",
        ranges: [{ min: 360, max: 10, color: "red" }],
      });
      expect(colorForAspect(fromNorth, 0)).toEqual(RED);
      expect(colorForAspect(fromNorth, 360)).toEqual(RED);
      expect(colorForAspect(fromNorth, 9.99)).toEqual(RED);
      expect(colorForAspect(fromNorth, 10)).toEqual(TRANSPARENT);
      expect(colorForAspect(fromNorth, 359.99)).toEqual(TRANSPARENT);
      const toNorth = normalize({
        type: "discrete",
        ranges: [{ min: 350, max: 360, color: "red" }],
      });
      expect(colorForAspect(toNorth, 359.99)).toEqual(RED);
      expect(colorForAspect(toNorth, 0)).toEqual(TRANSPARENT);
      // max 0 is less than min, so it wraps: [300, 360) and [0, 0)
      const wrapsToNorth = normalize({
        type: "discrete",
        ranges: [{ min: 300, max: 0, color: "red" }],
      });
      expect(colorForAspect(wrapsToNorth, 299.99)).toEqual(TRANSPARENT);
      expect(colorForAspect(wrapsToNorth, 300)).toEqual(RED);
      expect(colorForAspect(wrapsToNorth, 359.99)).toEqual(RED);
      expect(colorForAspect(wrapsToNorth, 0)).toEqual(TRANSPARENT);
      expect(colorForAspect(wrapsToNorth, 360)).toEqual(TRANSPARENT);
      // [360, 360) and [0, 0) are both empty, so this range covers nothing
      const empty = normalize({
        type: "discrete",
        ranges: [{ min: 360, max: 0, color: "red" }],
      });
      const lut = buildColorLut(empty);
      expect(lut.every((value) => value === 0)).toBe(true);
      for (const aspect of [0, 180, 359.999999, 360]) {
        expect(colorForAspect(empty, aspect)).toEqual(TRANSPARENT);
      }
    });

    test("first matching range wins where they overlap", () => {
      const scheme = normalize({
        type: "discrete",
        ranges: [
          { min: 0, max: 90, color: "red" },
          { min: 45, max: 180, color: "blue" },
          { min: 0, max: 360, color: "lime" },
        ],
      });
      expect(colorForAspect(scheme, 10)).toEqual(RED);
      expect(colorForAspect(scheme, 60)).toEqual(RED);
      expect(colorForAspect(scheme, 90)).toEqual(BLUE);
      expect(colorForAspect(scheme, 179)).toEqual(BLUE);
      expect(colorForAspect(scheme, 180)).toEqual(GREEN);
      expect(colorForAspect(scheme, 359)).toEqual(GREEN);
    });

    test("aspects in no range are transparent", () => {
      const scheme = normalize({
        type: "discrete",
        ranges: [
          { min: 80, max: 100, color: "red" },
          { min: 260, max: 280, color: "rgb(0 0 255 / 50%)" },
        ],
      });
      expect(colorForAspect(scheme, 0)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 90)).toEqual(RED);
      expect(colorForAspect(scheme, 180)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 270)).toEqual([0, 0, 255, 128]);
    });
  });

  test("aspects are taken modulo 360", () => {
    const scheme = normalizeColorScheme(colorSchemes.fourDirections);
    const north = colorForAspect(scheme, 0);
    const east = colorForAspect(scheme, 90);
    const south = colorForAspect(scheme, 180);
    const west = colorForAspect(scheme, 270);
    expect(colorForAspect(scheme, 360)).toEqual(north);
    expect(colorForAspect(scheme, 720)).toEqual(north);
    expect(colorForAspect(scheme, -0)).toEqual(north);
    expect(colorForAspect(scheme, -360)).toEqual(north);
    expect(colorForAspect(scheme, -1e-15)).toEqual(north);
    expect(colorForAspect(scheme, -90)).toEqual(west);
    expect(colorForAspect(scheme, -180)).toEqual(south);
    expect(colorForAspect(scheme, 450)).toEqual(east);
    expect(colorForAspect(scheme, -630)).toEqual(east);
    expect(colorForAspect(scheme, 3600 + 180)).toEqual(south);
  });

  test("non-finite aspects are transparent", () => {
    const schemes = [
      normalizeColorScheme(colorSchemes.eightDirections),
      normalizeColorScheme(colorSchemes.hueWheel),
      normalize({ type: "ramp", stops: [[0, "red"]] }),
    ];
    for (const scheme of schemes) {
      for (const aspect of [NaN, Infinity, -Infinity]) {
        expect(colorForAspect(scheme, aspect)).toEqual(TRANSPARENT);
      }
    }
  });

  test("a ramp without stops is transparent", () => {
    expect(colorForAspect({ type: "ramp", stops: [] }, 10)).toEqual(
      TRANSPARENT,
    );
  });

  test("alpha is from 0 to 255, not from 0 to 1 like a ColorInput array", () => {
    const scheme = normalize({
      type: "discrete",
      ranges: [{ min: 0, max: 360, color: "rgb(255 0 0 / 50%)" }],
    });
    const color = colorForAspect(scheme, 10);
    expect(color).toEqual([255, 0, 0, 128]);
    // as documented, dividing alpha by 255 makes it a ColorInput for the same color
    const [r, g, b, a] = color;
    expect(
      colorForAspect(
        normalize({
          type: "discrete",
          ranges: [{ min: 0, max: 360, color: [r, g, b, a / 255] }],
        }),
        10,
      ),
    ).toEqual(color);
  });

  test("returns a new array every time", () => {
    const scheme = ramp({ type: "ramp", stops: [[0, "red"]] });
    const color = colorForAspect(scheme, 10);
    color[0] = 0;
    expect(colorForAspect(scheme, 10)).toEqual(RED);
    expect(colorForAspect(scheme, 10)).not.toBe(colorForAspect(scheme, 10));
    expect(scheme.stops[0].color).toEqual(RED);
  });

  describe("ramp", () => {
    test("single stop colors everything", () => {
      const scheme = normalize({ type: "ramp", stops: [[123, "#11223344"]] });
      for (const aspect of [0, 90, 123, 200, 359.9]) {
        expect(colorForAspect(scheme, aspect)).toEqual([
          0x11, 0x22, 0x33, 0x44,
        ]);
      }
    });

    test("interpolates between stops", () => {
      const scheme = normalize({
        type: "ramp",
        stops: [
          [0, "black"],
          [100, "white"],
          [200, "red"],
        ],
      });
      expect(colorForAspect(scheme, 0)).toEqual(BLACK);
      expect(colorForAspect(scheme, 25)).toEqual([64, 64, 64, 255]);
      expect(colorForAspect(scheme, 50)).toEqual([128, 128, 128, 255]);
      expect(colorForAspect(scheme, 100)).toEqual(WHITE);
      expect(colorForAspect(scheme, 150)).toEqual([255, 128, 128, 255]);
      expect(colorForAspect(scheme, 200)).toEqual(RED);
    });

    test("interpolates alpha", () => {
      const scheme = normalize({
        type: "ramp",
        stops: [
          [0, "rgb(0 0 255 / 20%)"],
          [100, "rgb(0 0 255 / 60%)"],
        ],
      });
      expect(colorForAspect(scheme, 50)).toEqual([0, 0, 255, 102]);
    });

    test("interpolates with premultiplied alpha", () => {
      const scheme = normalize({
        type: "ramp",
        stops: [
          [0, "red"],
          [100, "transparent"],
          [200, "rgba(0, 0, 255, 0.5)"],
          [300, "rgb(0 255 0)"],
        ],
      });
      // fading to transparent keeps the hue instead of darkening to [128, 0, 0, 128]
      expect(colorForAspect(scheme, 50)).toEqual([255, 0, 0, 128]);
      expect(colorForAspect(scheme, 75)).toEqual([255, 0, 0, 64]);
      expect(colorForAspect(scheme, 99.9999)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 100)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 150)).toEqual([0, 0, 255, 64]);
      // blue at alpha 128 to green at alpha 255: premultiplied (0, 0, 64) + (0, 128, 0) over alpha 191.5
      expect(colorForAspect(scheme, 250)).toEqual([0, 170, 85, 192]);
    });

    test("fully transparent interpolated colors are [0, 0, 0, 0]", () => {
      // transparent colors can still carry rgb, like "#ff000000"
      const scheme = normalize({
        type: "ramp",
        stops: [
          [0, "#ff000000"],
          [100, "#0000ff00"],
          [200, "#00ff0000"],
          [300, "white"],
        ],
      });
      expect(colorForAspect(scheme, 50)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 150)).toEqual(TRANSPARENT);
      // exactly at a transparent stop that is interpolated from (not the last stop)
      expect(colorForAspect(scheme, 0)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 100)).toEqual(TRANSPARENT);
      expect(colorForAspect(scheme, 200)).toEqual(TRANSPARENT);
      // the premultiplied rgb of a transparent stop does not count, so the hue is white's
      expect(colorForAspect(scheme, 250)).toEqual([255, 255, 255, 128]);
      const lut = buildColorLut(scheme);
      for (let i = 0; i < LUT_BINS / 2; i++) {
        expect([i, Array.from(lut.subarray(i * 4, i * 4 + 4))]).toEqual([
          i,
          TRANSPARENT,
        ]);
      }
    });

    test("exactly at a stop is exactly the stop color", () => {
      const colors: RGBA[] = [
        [10, 20, 30, 77],
        [200, 100, 50, 255],
        [1, 2, 3, 1],
        [254, 253, 252, 254],
        [99, 98, 97, 77],
      ];
      const scheme = normalize({
        type: "ramp",
        stops: colors.map((color, i) => [
          i * 37.3 - 50,
          [color[0], color[1], color[2], color[3] / 255],
        ]),
      });
      colors.forEach((color, i) => {
        expect(colorForAspect(scheme, i * 37.3 - 50)).toEqual(color);
      });
    });

    test("duplicate stops make a hard edge, the later stop wins at the edge", () => {
      const scheme = normalize({
        type: "ramp",
        stops: [
          [0, "black"],
          [180, "white"],
          [180, "red"],
          [360, "blue"],
        ],
      });
      expect(colorForAspect(scheme, 179.999)).toEqual(WHITE);
      expect(colorForAspect(scheme, 180)).toEqual(RED);
      expect(colorForAspect(scheme, 180.001)).toEqual(RED);
      expect(colorForAspect(scheme, 270)).toEqual([128, 0, 128, 255]);
      const steps = normalize({
        type: "ramp",
        stops: [
          [0, "red"],
          [120, "red"],
          [120, "lime"],
          [240, "lime"],
          [240, "blue"],
          [360, "blue"],
        ],
      });
      expect(colorForAspect(steps, 60)).toEqual(RED);
      expect(colorForAspect(steps, 119.99)).toEqual(RED);
      expect(colorForAspect(steps, 120)).toEqual(GREEN);
      expect(colorForAspect(steps, 239.99)).toEqual(GREEN);
      expect(colorForAspect(steps, 240)).toEqual(BLUE);
      expect(colorForAspect(steps, 359.99)).toEqual(BLUE);
    });

    test("duplicate stops at the ends", () => {
      const scheme = normalize({
        type: "ramp",
        stops: [
          [90, "red"],
          [90, "blue"],
          [180, "lime"],
          [180, "white"],
        ],
      });
      expect(colorForAspect(scheme, 90)).toEqual(BLUE);
      expect(colorForAspect(scheme, 135)).toEqual([0, 128, 128, 255]);
      expect(colorForAspect(scheme, 180)).toEqual(WHITE);
      // outside of the stops, the first and last stop colors
      expect(colorForAspect(scheme, 80)).toEqual(RED);
      expect(colorForAspect(scheme, 190)).toEqual(WHITE);
    });

    test("all stops at one aspect make hard edges there and opposite it", () => {
      const scheme = normalize({
        type: "ramp",
        stops: [
          [90, "red"],
          [90, "lime"],
          [90, "blue"],
        ],
      });
      expect(colorForAspect(scheme, 90)).toEqual(BLUE);
      expect(colorForAspect(scheme, 89.99)).toEqual(RED);
      expect(colorForAspect(scheme, 0)).toEqual(RED);
      expect(colorForAspect(scheme, 270.01)).toEqual(RED);
      expect(colorForAspect(scheme, 90.01)).toEqual(BLUE);
      expect(colorForAspect(scheme, 180)).toEqual(BLUE);
      expect(colorForAspect(scheme, 269.99)).toEqual(BLUE);
      // opposite the stops, both ends are equally close: the last stop wins ties
      expect(colorForAspect(scheme, 270)).toEqual(BLUE);
    });

    test("partial circle uses the closer end stop outside of the stops", () => {
      const scheme = normalize({
        type: "ramp",
        colors: ["red", "blue"],
        range: [90, 270],
      });
      expect(colorForAspect(scheme, 90)).toEqual(RED);
      expect(colorForAspect(scheme, 180)).toEqual([128, 0, 128, 255]);
      expect(colorForAspect(scheme, 270)).toEqual(BLUE);
      expect(colorForAspect(scheme, 80)).toEqual(RED);
      expect(colorForAspect(scheme, 1)).toEqual(RED);
      expect(colorForAspect(scheme, 300)).toEqual(BLUE);
      expect(colorForAspect(scheme, 359)).toEqual(BLUE);
      // north is equally far from both ends: the last stop wins ties
      expect(colorForAspect(scheme, 0)).toEqual(BLUE);
    });

    test("closer end is measured around the circle", () => {
      // stops from 10 to 100: the gap is 100 -> 370, its middle at 235
      const scheme = normalize({
        type: "ramp",
        stops: [
          [10, "red"],
          [100, "blue"],
        ],
      });
      expect(colorForAspect(scheme, 5)).toEqual(RED);
      expect(colorForAspect(scheme, 300)).toEqual(RED);
      expect(colorForAspect(scheme, 235.1)).toEqual(RED);
      expect(colorForAspect(scheme, 235)).toEqual(BLUE);
      expect(colorForAspect(scheme, 234.9)).toEqual(BLUE);
      expect(colorForAspect(scheme, 101)).toEqual(BLUE);
    });

    test("range wrapping through north", () => {
      const scheme = normalize({
        type: "ramp",
        colors: ["red", "lime", "blue"],
        range: [270, 90],
      });
      expect(colorForAspect(scheme, 270)).toEqual(RED);
      expect(colorForAspect(scheme, 315)).toEqual([128, 128, 0, 255]);
      expect(colorForAspect(scheme, 0)).toEqual(GREEN);
      expect(colorForAspect(scheme, 360)).toEqual(GREEN);
      expect(colorForAspect(scheme, 45)).toEqual([0, 128, 128, 255]);
      expect(colorForAspect(scheme, 90)).toEqual(BLUE);
      // outside: closer end
      expect(colorForAspect(scheme, 100)).toEqual(BLUE);
      expect(colorForAspect(scheme, 260)).toEqual(RED);
      // the middle of the gap is equally far from both ends: the last stop wins ties
      expect(colorForAspect(scheme, 180)).toEqual(BLUE);
    });

    test("stops below 0 and above 360", () => {
      const below = normalize({
        type: "ramp",
        stops: [
          [-90, "red"],
          [90, "blue"],
        ],
      });
      expect(colorForAspect(below, 270)).toEqual(RED);
      expect(colorForAspect(below, -90)).toEqual(RED);
      expect(colorForAspect(below, 0)).toEqual([128, 0, 128, 255]);
      expect(colorForAspect(below, 90)).toEqual(BLUE);
      const above = normalize({
        type: "ramp",
        stops: [
          [270, "red"],
          [450, "blue"],
        ],
      });
      expect(above).toEqual(below);
      const far = normalize({
        type: "ramp",
        stops: [
          [990, "red"],
          [1170, "blue"],
        ],
      });
      expect(far).toEqual(below);
      const wholeTurn = normalize({
        type: "ramp",
        stops: [
          [-45, "red"],
          [135, "lime"],
          [315, "blue"],
        ],
      });
      expect(colorForAspect(wholeTurn, 315)).toEqual(RED);
      expect(colorForAspect(wholeTurn, 314.99)).toEqual([0, 0, 255, 255]);
      expect(colorForAspect(wholeTurn, 45)).toEqual([128, 128, 0, 255]);
      expect(colorForAspect(wholeTurn, 225)).toEqual([0, 128, 128, 255]);
    });
  });
});

describe("buildColorLut", () => {
  const schemes: [string, NormalizedColorScheme][] = [
    ...Object.entries(colorSchemes).map(
      ([name, scheme]): [string, NormalizedColorScheme] => [
        name,
        normalizeColorScheme(scheme),
      ],
    ),
    [
      "partial ramp with alpha",
      normalize({
        type: "ramp",
        stops: [
          [-30, "transparent"],
          [45, "rgb(255 0 0 / 0.3)"],
          [45, "orange"],
          [200, "#00f8"],
        ],
      }),
    ],
    [
      "sparse discrete",
      normalize({
        type: "discrete",
        ranges: [
          { min: 350, max: 10, color: "red" },
          { min: 170, max: 190.05, color: "blue" },
        ],
      }),
    ],
  ];

  test.each(schemes)("%s: every bin matches colorForAspect", (_, scheme) => {
    const lut = buildColorLut(scheme);
    expect(lut).toBeInstanceOf(Uint8ClampedArray);
    expect(lut.length).toBe(LUT_BINS * 4);
    for (let i = 0; i < LUT_BINS; i++) {
      const expected = colorForAspect(scheme, ((i + 0.5) * 360) / LUT_BINS);
      const actual = Array.from(lut.subarray(i * 4, i * 4 + 4));
      if (actual.some((value, channel) => value !== expected[channel])) {
        expect([i, actual]).toEqual([i, expected]);
      }
    }
  });

  test("bin mapping", () => {
    expect(LUT_BINS).toBe(3600);
    const scheme = normalize({
      type: "discrete",
      ranges: [
        { min: 0, max: 0.1, color: "red" },
        { min: 0.1, max: 0.2, color: "lime" },
        { min: 359.9, max: 360, color: "blue" },
        { min: 90, max: 90.15, color: "white" },
      ],
    });
    const lut = buildColorLut(scheme);
    const bin = (aspect: number) => {
      const i = Math.floor((aspect * LUT_BINS) / 360) * 4;
      return Array.from(lut.subarray(i, i + 4));
    };
    expect(bin(0)).toEqual(RED);
    expect(bin(0.099)).toEqual(RED);
    expect(bin(0.1)).toEqual(GREEN);
    expect(bin(0.199)).toEqual(GREEN);
    expect(bin(0.2)).toEqual(TRANSPARENT);
    expect(bin(359.9)).toEqual(BLUE);
    expect(bin(359.999)).toEqual(BLUE);
    expect(bin(359.89)).toEqual(TRANSPARENT);
    // bins sample their centers: 90.1-90.2 is centered at 90.15, outside of [90, 90.15)
    expect(bin(90)).toEqual(WHITE);
    expect(Array.from(lut.subarray(901 * 4, 902 * 4))).toEqual(TRANSPARENT);
  });

  test("hue wheel bins", () => {
    const lut = buildColorLut(normalizeColorScheme(colorSchemes.hueWheel));
    // bin 0 is centered at 0.05 degrees: red with a hint of green that rounds away
    expect(Array.from(lut.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    // bin 600 is centered at 60.05 degrees: just past yellow
    expect(Array.from(lut.subarray(2400, 2404))).toEqual([255, 255, 0, 255]);
    // bin 1800 is centered at 180.05 degrees: just past cyan
    expect(Array.from(lut.subarray(7200, 7204))).toEqual([0, 255, 255, 255]);
    // bin 1500 is centered at 150.05 degrees, halfway from green to cyan
    expect(Array.from(lut.subarray(6000, 6004))).toEqual([0, 255, 128, 255]);
  });

  test("builds quickly", () => {
    const scheme = normalize({
      type: "ramp",
      stops: Array.from({ length: 32 }, (_, i) => [
        i * 11,
        `hsl(${i * 40} 80% 50% / ${i / 31})`,
      ]),
    });
    for (let i = 0; i < 5; i++) buildColorLut(scheme); // warm up
    const times: number[] = [];
    for (let i = 0; i < 11; i++) {
      const start = performance.now();
      buildColorLut(scheme);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    // a generous bound so this is not flaky on slow, shared CI runners, where it took 5ms; it typically takes well
    // under 1ms, so this only catches a pathologically slow build
    expect(times[5]).toBeLessThan(100);
  });
});
