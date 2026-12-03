import {
  colorSchemes,
  DEFAULT_COLOR_SCHEME,
  normalizeColorScheme,
} from "./color-scheme";
import {
  decodeOptions,
  DEFAULT_MIN_SLOPE,
  encodeOptions,
  normalizeOptions,
} from "./options";
import type {
  AspectColorScheme,
  AspectTileOptions,
  ColorInput,
  NormalizedAspectTileOptions,
} from "./types";

/** Normalizes options, bypassing the static types to test runtime validation of untyped input. */
const normalize = (options: unknown) =>
  normalizeOptions(options as AspectTileOptions);

const defaults: NormalizedAspectTileOptions = {
  colors: normalizeColorScheme(DEFAULT_COLOR_SCHEME),
  flatColor: [0, 0, 0, 0],
  minSlope: DEFAULT_MIN_SLOPE,
};

describe("normalizeOptions", () => {
  test("defaults", () => {
    expect(DEFAULT_MIN_SLOPE).toBe(1);
    expect(normalizeOptions()).toEqual(defaults);
    expect(normalizeOptions(undefined)).toEqual(defaults);
    expect(normalizeOptions({})).toEqual(defaults);
    expect(
      normalizeOptions({
        colors: undefined,
        flatColor: undefined,
        minSlope: undefined,
      }),
    ).toEqual(defaults);
  });

  test("custom options", () => {
    expect(
      normalizeOptions({
        colors: colorSchemes.hueWheel,
        flatColor: "rgb(10 20 30 / 50%)",
        minSlope: 2.5,
      }),
    ).toEqual({
      colors: normalizeColorScheme(colorSchemes.hueWheel),
      flatColor: [10, 20, 30, 128],
      minSlope: 2.5,
    });
    expect(normalizeOptions({ flatColor: [1, 2, 3] }).flatColor).toEqual([
      1, 2, 3, 255,
    ]);
  });

  test("does not modify the options", () => {
    const options: AspectTileOptions = {
      colors: {
        type: "ramp",
        stops: [
          [400, "red"],
          [100, [1, 2, 3, 0.5]],
        ],
      },
      flatColor: [1, 2, 3],
      minSlope: 5,
    };
    const copy = structuredClone(options);
    normalizeOptions(options);
    expect(options).toEqual(copy);
  });

  test("options must be an object", () => {
    for (const [options, text] of [
      [null, "null"],
      [1, "1"],
      ["colors", '"colors"'],
      [[], "an array"],
      [true, "true"],
      [new Date(0), "an object"],
      [() => {}, "a function"],
    ]) {
      expect(() => normalize(options)).toThrow(
        `Invalid aspect tile options: expected an object, got ${text}`,
      );
    }
    expect(() => normalize(Object.create(null))).not.toThrow();
  });

  test("unknown options", () => {
    expect(() => normalize({ color: colorSchemes.hueWheel })).toThrow(
      'Unknown aspect tile option "color", expected one of "colors", "flatColor", "minSlope"',
    );
    expect(() => normalize({ minslope: 3 })).toThrow(
      /^Unknown aspect tile option "minslope"/,
    );
    expect(() => normalize({ flatColor: "red", extra: null })).toThrow(
      /^Unknown aspect tile option "extra"/,
    );
    // an unknown option that is undefined counts as not set, like a known one
    expect(normalize({ color: undefined })).toEqual(defaults);
  });

  test("invalid flatColor", () => {
    expect(() => normalizeOptions({ flatColor: "nope" })).toThrow(
      'Invalid aspect tile option "flatColor": Invalid color "nope"',
    );
    expect(() => normalize({ flatColor: 5 })).toThrow(
      /^Invalid aspect tile option "flatColor": Invalid color 5/,
    );
    expect(() => normalize({ flatColor: null })).toThrow(
      /^Invalid aspect tile option "flatColor": Invalid color null/,
    );
  });

  test("invalid minSlope", () => {
    for (const [minSlope, text] of [
      [-0.001, "-0.001"],
      [90, "90"],
      [1000, "1000"],
      [NaN, "NaN"],
      [Infinity, "Infinity"],
      [-Infinity, "-Infinity"],
      ["1", '"1"'],
      [null, "null"],
      [[1], "an array"],
    ]) {
      expect(() => normalize({ minSlope })).toThrow(
        `Invalid aspect tile option "minSlope": expected a number of degrees from 0 (inclusive) to 90 (exclusive), got ${text}`,
      );
    }
  });

  test("valid minSlope", () => {
    expect(normalizeOptions({ minSlope: 0 }).minSlope).toBe(0);
    expect(normalizeOptions({ minSlope: 89.999 }).minSlope).toBe(89.999);
    expect(Object.is(normalizeOptions({ minSlope: -0 }).minSlope, 0)).toBe(
      true,
    );
  });

  test("invalid colors", () => {
    expect(() =>
      normalize({ colors: { type: "discrete", ranges: [] } }),
    ).toThrow(/^Invalid aspect color scheme: ranges: /);
    expect(() => normalize({ colors: "eightDirections" })).toThrow(
      /^Invalid aspect color scheme: expected an object/,
    );
    expect(() => normalize({ colors: null })).toThrow(
      /^Invalid aspect color scheme: expected an object/,
    );
    // unknown keys are rejected inside the color scheme too, unless they are undefined
    expect(() =>
      normalize({
        colors: { type: "ramp", colors: ["red", "blue"], ranges: [270, 90] },
      }),
    ).toThrow(
      /^Invalid aspect color scheme: unknown key "ranges" for a "ramp" scheme, .*did you mean "range"\?/,
    );
    expect(
      normalize({
        colors: { ...colorSchemes.hueWheel, ranges: undefined },
      }),
    ).toEqual(normalizeOptions({ colors: colorSchemes.hueWheel }));
    // a range from an aspect back to the same aspect
    expect(() =>
      normalizeOptions({
        colors: { type: "ramp", colors: ["red", "blue"], range: [360, 0] },
      }),
    ).toThrow(
      /^Invalid aspect color scheme: range: start and end must be different modulo 360 /,
    );
  });

  test("normalized colors have alpha from 0 to 255", () => {
    // so they are not ColorInput arrays (alpha from 0 to 1) until alpha is divided by 255
    const { flatColor } = normalizeOptions({ flatColor: "#ff000080" });
    expect(flatColor).toEqual([255, 0, 0, 128]);
    const [r, g, b, a] = flatColor;
    expect(
      normalizeOptions({ flatColor: [r, g, b, a / 255] }).flatColor,
    ).toEqual(flatColor);
  });
});

describe("encodeOptions", () => {
  test("defaults", () => {
    expect(encodeOptions(defaults)).toBe(
      "colors=discrete&flatColor=00000000&minSlope=1&ranges=" +
        encodeURIComponent(
          [
            "337.5*22.5*ff0000ff",
            "22.5*67.5*ffa600ff",
            "67.5*112.5*ffff00ff",
            "112.5*157.5*00ff00ff",
            "157.5*202.5*00ffffff",
            "202.5*247.5*00a6ffff",
            "247.5*292.5*0000ffff",
            "292.5*337.5*ff00ffff",
          ].join("~"),
        ),
    );
  });

  test("discrete", () => {
    expect(
      encodeOptions(
        normalizeOptions({
          colors: {
            type: "discrete",
            ranges: [
              { min: 300, max: 60, color: "red" },
              { min: 0.125, max: 1e-7, color: "#12345678" },
            ],
          },
          flatColor: "white",
          minSlope: 0,
        }),
      ),
    ).toBe(
      "colors=discrete&flatColor=ffffffff&minSlope=0&ranges=300*60*ff0000ff~0.125*1e-7*12345678",
    );
  });

  test("ramp", () => {
    expect(
      encodeOptions(
        normalizeOptions({
          colors: {
            type: "ramp",
            stops: [
              [-90, "red"],
              [90, "#00f8"],
            ],
          },
          minSlope: 2.5,
        }),
      ),
    ).toBe(
      "colors=ramp&flatColor=00000000&minSlope=2.5&stops=270*ff0000ff~450*0000ff88",
    );
    expect(
      encodeOptions(normalizeOptions({ colors: colorSchemes.hueWheel })),
    ).toBe(
      "colors=ramp&flatColor=00000000&minSlope=1&stops=0*ff0000ff~60*ffff00ff~120*00ff00ff~180*00ffffff~240*0000ffff~300*ff00ffff~360*ff0000ff",
    );
  });

  test("keys are sorted and values are URL encoded", () => {
    const encoded = encodeOptions({
      colors: {
        type: "ramp",
        stops: [
          { value: 1e-7, color: [1, 2, 3, 4] },
          { value: 1e21, color: [5, 6, 7, 8] },
        ],
      },
      flatColor: [255, 255, 255, 255],
      minSlope: 1e-10,
    });
    expect(encoded).toBe(
      "colors=ramp&flatColor=ffffffff&minSlope=1e-10&stops=1e-7*01020304~1e%2B21*05060708",
    );
    const keys = encoded.split("&").map((part) => part.split("=")[0]);
    expect(keys).toEqual([...keys].sort());
  });

  test("is deterministic", () => {
    const options = normalizeOptions({ colors: colorSchemes.fourDirections });
    const reordered: NormalizedAspectTileOptions = {
      minSlope: options.minSlope,
      flatColor: options.flatColor,
      colors: options.colors,
    };
    expect(encodeOptions(reordered)).toBe(encodeOptions(options));
    expect(encodeOptions(structuredClone(options))).toBe(
      encodeOptions(options),
    );
  });

  test("rejects unknown color scheme types", () => {
    expect(() =>
      encodeOptions({
        ...defaults,
        colors: { type: "gradient" } as any,
      }),
    ).toThrow(
      'Invalid aspect color scheme: type: expected "discrete" or "ramp", got "gradient"',
    );
  });
});

/** Small deterministic pseudo-random number generator (mulberry32) so failures are reproducible. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomSchemes(count: number, seed: number): AspectColorScheme[] {
  const rand = random(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const color = (): ColorInput => {
    switch (int(4)) {
      case 0:
        return [int(256), int(256), int(256), rand()];
      case 1:
        return [int(256), int(256), int(256)];
      case 2:
        return `#${int(0x1000000).toString(16).padStart(6, "0")}`;
      default:
        return `hsl(${rand() * 720 - 360} ${rand() * 100}% ${rand() * 100}% / ${rand()})`;
    }
  };
  const angle = () => {
    switch (int(4)) {
      case 0:
        return int(361);
      case 1:
        return [0, 360, 22.5, 337.5][int(4)];
      default:
        return rand() * 360;
    }
  };
  const schemes: AspectColorScheme[] = [];
  while (schemes.length < count) {
    switch (int(3)) {
      case 0: {
        const ranges = Array.from({ length: 1 + int(8) }, () => ({
          min: angle(),
          max: angle(),
          color: color(),
        })).filter(({ min, max }) => min !== max);
        if (ranges.length) schemes.push({ type: "discrete", ranges });
        break;
      }
      case 1: {
        const base = rand() < 0.3 ? int(5) * 360 - 720 : rand() * 1440 - 720;
        const span = rand() < 0.3 ? 360 : rand() * 360;
        const stops: [number, ColorInput][] = [];
        for (let i = 1 + int(8); i > 0; i--) {
          const value =
            stops.length && rand() < 0.2
              ? stops[int(stops.length)][0] // duplicate stop
              : base + (rand() < 0.2 ? int(2) * span : rand() * span);
          stops.push([value, color()]);
        }
        schemes.push({ type: "ramp", stops });
        break;
      }
      default: {
        const colors = Array.from({ length: 2 + int(7) }, color);
        const start = rand() < 0.5 ? int(361) : rand() * 1080 - 360;
        const end = start + (rand() < 0.5 ? 1 : -1) * (0.001 + rand() * 359);
        schemes.push(
          rand() < 0.2
            ? { type: "ramp", colors }
            : { type: "ramp", colors, range: [start, end] },
        );
      }
    }
  }
  return schemes;
}

describe("decodeOptions", () => {
  const encoded = encodeOptions(
    normalizeOptions({
      colors: colorSchemes.hueWheel,
      flatColor: "#11223344",
      minSlope: 3,
    }),
  );
  const expected = normalizeOptions({
    colors: colorSchemes.hueWheel,
    flatColor: "#11223344",
    minSlope: 3,
  });

  test("full URL or just the query", () => {
    expect(decodeOptions(`aspect-raster://12/34/56?${encoded}`)).toEqual(
      expected,
    );
    expect(decodeOptions(`https://example.com/tiles?${encoded}`)).toEqual(
      expected,
    );
    expect(decodeOptions(`?${encoded}`)).toEqual(expected);
    expect(decodeOptions(encoded)).toEqual(expected);
  });

  test("missing keys get defaults", () => {
    expect(decodeOptions("")).toEqual(defaults);
    expect(decodeOptions("aspect-raster://12/34/56")).toEqual(defaults);
    expect(decodeOptions("aspect-raster://12/34/56?")).toEqual(defaults);
    expect(decodeOptions("minSlope=5")).toEqual({ ...defaults, minSlope: 5 });
    expect(decodeOptions("flatColor=ff000080")).toEqual({
      ...defaults,
      flatColor: [255, 0, 0, 128],
    });
    // the stops of a color scheme without a type are ignored
    expect(decodeOptions("stops=0*ff0000ff")).toEqual(defaults);
  });

  test("ignores unknown keys, empty parts and malformed unknown keys", () => {
    expect(
      decodeOptions(
        `x://1/2/3?foo=bar&&${encoded}&extra&%E0%A4%A=1&ranges=nonsense&`,
      ),
    ).toEqual(expected);
  });

  test("keys and values are URL decoded", () => {
    expect(decodeOptions("%6DinSlope=1e%2B1")).toEqual({
      ...defaults,
      minSlope: 10,
    });
  });

  test("everything after the first ? is the query", () => {
    expect(decodeOptions("a://1/2/3?flatColor=ff0000ff&x=a?b")).toEqual({
      ...defaults,
      flatColor: [255, 0, 0, 255],
    });
    expect(() => decodeOptions("a://1/2/3?minSlope=2?minSlope=3")).toThrow(
      'Invalid aspect tile URL option "minSlope": expected a number, got "2?minSlope=3"',
    );
  });

  test("the last of repeated keys wins", () => {
    expect(decodeOptions("minSlope=2&minSlope=3").minSlope).toBe(3);
  });

  test("malformed values", () => {
    const cases: [string, string | RegExp][] = [
      [
        "colors=gradient",
        'Invalid aspect tile URL option "colors": expected "discrete" or "ramp", got "gradient"',
      ],
      [
        "colors=",
        'Invalid aspect tile URL option "colors": expected "discrete" or "ramp", got ""',
      ],
      [
        "colors=discrete",
        'Invalid aspect tile URL option "ranges": required when colors=discrete',
      ],
      [
        "colors=ramp&ranges=0*90*ff0000ff",
        'Invalid aspect tile URL option "stops": required when colors=ramp',
      ],
      [
        "colors=discrete&ranges=",
        'Invalid aspect tile URL option "ranges": expected items like min*max*rrggbbaa separated by "~", got ""',
      ],
      [
        "colors=discrete&ranges=0*90*ff0000ff~0*90",
        'Invalid aspect tile URL option "ranges": expected items like min*max*rrggbbaa separated by "~", got "0*90"',
      ],
      [
        "colors=ramp&stops=0*90*ff0000ff",
        'Invalid aspect tile URL option "stops": expected items like value*rrggbbaa separated by "~", got "0*90*ff0000ff"',
      ],
      [
        "colors=ramp&stops=0*ff0000ff~",
        'Invalid aspect tile URL option "stops": expected items like value*rrggbbaa separated by "~", got ""',
      ],
      [
        "colors=discrete&ranges=0*abc*ff0000ff",
        'Invalid aspect tile URL option "ranges": expected a number, got "abc"',
      ],
      [
        "colors=ramp&stops=*ff0000ff",
        'Invalid aspect tile URL option "stops": expected a number, got ""',
      ],
      [
        "colors=ramp&stops=0x10*ff0000ff",
        'Invalid aspect tile URL option "stops": expected a number, got "0x10"',
      ],
      [
        "colors=ramp&stops=1e999*ff0000ff",
        'Invalid aspect tile URL option "stops": expected a number, got "1e999"',
      ],
      [
        "colors=ramp&stops=0*red",
        /^Invalid aspect tile URL option "stops": Invalid color "red"/,
      ],
      [
        "colors=ramp&stops=0*ff0000",
        /^Invalid aspect tile URL option "stops": Invalid color "ff0000"/,
      ],
      [
        "colors=discrete&ranges=0*90*ff0000fg",
        /^Invalid aspect tile URL option "ranges": Invalid color "ff0000fg"/,
      ],
      [
        "flatColor=%23ff0000ff",
        /^Invalid aspect tile URL option "flatColor": Invalid color "#ff0000ff"/,
      ],
      [
        "flatColor=transparent",
        /^Invalid aspect tile URL option "flatColor": Invalid color "transparent"/,
      ],
      [
        "minSlope=",
        'Invalid aspect tile URL option "minSlope": expected a number, got ""',
      ],
      [
        "minSlope=%201",
        'Invalid aspect tile URL option "minSlope": expected a number, got " 1"',
      ],
      [
        "minSlope=Infinity",
        'Invalid aspect tile URL option "minSlope": expected a number, got "Infinity"',
      ],
      [
        "minSlope=%E0%A4%A",
        'Invalid aspect tile URL option "minSlope": malformed URL encoding "%E0%A4%A"',
      ],
      // well formed values that are not valid options
      [
        "minSlope=90",
        'Invalid aspect tile option "minSlope": expected a number of degrees from 0 (inclusive) to 90 (exclusive), got 90',
      ],
      [
        "colors=discrete&ranges=0*400*ff0000ff",
        "Invalid aspect color scheme: ranges[0].max: expected a number from 0 to 360, got 400",
      ],
      [
        "colors=discrete&ranges=90*90*ff0000ff",
        "Invalid aspect color scheme: ranges[0]: min and max must be different, got 90 for both",
      ],
      [
        "colors=ramp&stops=0*ff0000ff~400*ff0000ff",
        "Invalid aspect color scheme: stops: must span at most 360 degrees, got 0 to 400",
      ],
    ];
    for (const [query, message] of cases) {
      expect(() => decodeOptions(`aspect-raster://1/2/3?${query}`)).toThrow(
        message,
      );
    }
  });

  test("never contains template placeholders", () => {
    for (const scheme of [
      ...Object.values(colorSchemes),
      ...randomSchemes(200, 7),
    ]) {
      const encoded = encodeOptions(
        normalizeOptions({ colors: scheme, flatColor: "#abcdef12" }),
      );
      expect(encoded).not.toMatch(/[{}]/);
      expect(encoded).not.toMatch(/[ #?/]/);
    }
  });

  describe("round trip", () => {
    const check = (options: AspectTileOptions) => {
      const normalized = normalizeOptions(options);
      const encoded = encodeOptions(normalized);
      expect(decodeOptions(encoded)).toEqual(normalized);
      expect(decodeOptions(`aspect-raster://12/34/56?${encoded}`)).toEqual(
        normalized,
      );
      // and encoding is stable
      expect(encodeOptions(decodeOptions(encoded))).toBe(encoded);
    };

    test("defaults", () => {
      check({});
      expect(decodeOptions(encodeOptions(defaults))).toEqual(defaults);
    });

    test.each(Object.keys(colorSchemes))("preset %s", (name) => {
      check({ colors: colorSchemes[name as keyof typeof colorSchemes] });
    });

    test("custom schemes", () => {
      const schemes: AspectColorScheme[] = [
        {
          type: "discrete",
          ranges: [
            { min: 0, max: 360, color: "rgb(1 2 3 / 0.1)" },
            { min: 360, max: 0, color: "transparent" },
            { min: 1 / 3, max: 2 / 3, color: [10, 20, 30, 0.75] },
          ],
        },
        { type: "ramp", stops: [[42, "red"]] },
        {
          type: "ramp",
          stops: [
            [-1e-7, "red"],
            [359.9999999, "blue"],
          ],
        },
        {
          type: "ramp",
          stops: [
            [-45, "red"],
            [0, "transparent"],
            [0, "rgba(0, 0, 255, 0.5)"],
            [0, "lime"],
            [315, "white"],
          ],
        },
        {
          type: "ramp",
          stops: [
            [1080.5, "red"],
            [1080.25, "blue"],
          ],
        },
        {
          type: "ramp",
          stops: [
            [-0.1, "red"],
            [359.9, "blue"],
          ],
        },
        { type: "ramp", colors: ["red", "blue"], range: [270, 90] },
        { type: "ramp", colors: ["red", "blue", "lime"], range: [0.3, 360.3] },
        {
          type: "ramp",
          colors: ["red", "#0000", "blue", "lime"],
          range: [350.7, 350.6],
        },
        {
          type: "ramp",
          colors: ["red", "blue", "lime", "white", "black", "cyan", "yellow"],
          range: [0.1, 0.7],
        },
      ];
      for (const colors of schemes) {
        check({ colors });
        check({ colors, flatColor: "rgb(255 0 0 / 0.5)", minSlope: 0 });
        check({ colors, flatColor: [1, 2, 3, 0.004], minSlope: 1 / 3 });
        check({ colors, minSlope: 89.99999999999 });
      }
    });

    test("colors ranges at the edge of the span limit", () => {
      // Spans a hair under the limit as given, but over it once shifted into the first turn, where decoding
      // checks them. They must be rejected up front instead of making a URL that fails every tile request.
      for (const range of [
        [-0.3, 359.700000001],
        [-100.1, 259.900000001],
      ] as [number, number][]) {
        expect(() =>
          normalizeOptions({
            colors: { type: "ramp", colors: ["red", "blue"], range },
          }),
        ).toThrow(
          `Invalid aspect color scheme: range: must span at most 360 degrees, got [${range[0]}, ${range[1]}]`,
        );
      }
      check({
        colors: { type: "ramp", colors: ["red", "blue"], range: [-0.3, 359.7] },
      });
      check({
        colors: {
          type: "ramp",
          colors: ["red", "blue"],
          range: [-100.1, 259.9000000009],
        },
      });
    });

    test("colors ranges around the whole circle", () => {
      for (const range of [
        [0, 360],
        [360, 720],
        [-360, 0],
        [10, 370],
        [-405.185, -45.185],
      ] as [number, number][]) {
        check({
          colors: { type: "ramp", colors: ["red", "lime", "blue"], range },
        });
      }
      // backwards, from an aspect through north back to the same aspect, which used to make a URL with every stop
      // at one aspect
      for (const range of [
        [360, 0],
        [0, -360],
        [370, 10],
        [-405.185, -765.185],
      ] as [number, number][]) {
        expect(() =>
          normalizeOptions({
            colors: { type: "ramp", colors: ["red", "lime", "blue"], range },
          }),
        ).toThrow(
          /^Invalid aspect color scheme: range: start and end must be different modulo 360 /,
        );
      }
    });

    test("random schemes", () => {
      const rand = random(42);
      for (const colors of randomSchemes(500, 1)) {
        check({
          colors,
          flatColor: [rand() * 255, rand() * 255, rand() * 255, rand()],
          minSlope: rand() < 0.5 ? rand() * 90 : Math.floor(rand() * 90),
        });
      }
    });
  });
});
