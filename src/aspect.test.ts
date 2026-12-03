import {
  aspectDegrees,
  computeGradients,
  metersPerPixel,
  renderAspect,
} from "./aspect";
import type { GradientGrid } from "./aspect";
import { HeightTile } from "./height-tile";
import type { RGBA } from "./types";

/** Test color lookup table: bin `k` (0.1 degree wide) is `[k % 256, floor(k / 256), 7, 255]`, so pixels decode. */
const BINS = 3600;
const LUT = makeLut(BINS);
const FLAT: RGBA = [1, 2, 3, 4];
/** A tile just south of the equator */
const EQUATOR = { z: 14, y: 8192 };
const DIRECTIONS = [0, 45, 90, 135, 180, 225, 270, 315, 30, 200, 333.3, 0.05];

function makeLut(bins: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(bins * 4);
  for (let k = 0; k < bins; k++) {
    lut.set([k & 255, k >> 8, 7, 255], k * 4);
  }
  return lut;
}

type Pixel = number | "flat" | "transparent";
interface Image {
  size: number;
  data: Uint8ClampedArray;
}

/** Decodes a pixel rendered with `LUT` and `FLAT` into the aspect at the middle of its bin. */
function pixel(
  data: Uint8ClampedArray,
  size: number,
  x: number,
  y: number,
): Pixel {
  const i = (y * size + x) * 4;
  const [r, g, b, a] = data.subarray(i, i + 4);
  if (r === 0 && g === 0 && b === 0 && a === 0) return "transparent";
  if (r === FLAT[0] && g === FLAT[1] && b === FLAT[2] && a === FLAT[3]) {
    return "flat";
  }
  if (b !== 7 || a !== 255) {
    throw new Error(`unexpected color ${r},${g},${b},${a}`);
  }
  return ((r + g * 256 + 0.5) * 360) / BINS;
}

/** Absolute difference between two compass angles, from 0 to 180. */
function angleDiff(a: number, b: number): number {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/** The gradient of pixel `(x, y)` of a grid, for `x` and `y` from -1 to width / height. */
function gradientAt(grid: GradientGrid, x: number, y: number) {
  const i = (y + 1) * (grid.width + 2) + (x + 1);
  return { gx: grid.gx[i], gy: grid.gy[i] };
}

/**
 * A plane facing `aspect` degrees whose elevation drops `rise` meters per pixel in that direction. North is -y.
 */
function plane(aspect: number, rise: number, base = 1000) {
  const rad = (aspect * Math.PI) / 180;
  const east = Math.sin(rad);
  const north = Math.cos(rad);
  return (x: number, y: number) => base - rise * (x * east - y * north);
}

/**
 * A `width` x `height` tile, with its 8 neighbors, of elevations from `f(x, y)` where `x, y` are pixel coordinates
 * of the center tile. Neighbors at the indexes in `missing` (`[nw, n, ne, w, c, e, sw, s, se]`) are left out.
 */
function tileFromFunction(
  width: number,
  height: number,
  f: (x: number, y: number) => number,
  missing: number[] = [],
): HeightTile {
  const neighbors: (HeightTile | undefined)[] = [];
  for (let i = 0; i < 9; i++) {
    if (missing.includes(i)) {
      neighbors.push(undefined);
      continue;
    }
    const offsetX = ((i % 3) - 1) * width;
    const offsetY = (Math.floor(i / 3) - 1) * height;
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        data[y * width + x] = f(x + offsetX, y + offsetY);
      }
    }
    neighbors.push(HeightTile.fromRawDem({ width, height, data }));
  }
  const tile = HeightTile.combineNeighbors(neighbors);
  if (!tile) throw new Error("missing center tile");
  return tile;
}

function render(
  tile: HeightTile | GradientGrid,
  options: {
    outputSize?: number;
    z?: number;
    y?: number;
    minSlope?: number;
    lut?: Uint8ClampedArray;
    flatColor?: RGBA;
  } = {},
): Image {
  const gradients = tile instanceof HeightTile ? computeGradients(tile) : tile;
  const size = options.outputSize ?? gradients.width;
  const data = renderAspect({
    gradients,
    z: options.z ?? EQUATOR.z,
    y: options.y ?? EQUATOR.y,
    outputSize: size,
    lut: options.lut ?? LUT,
    flatColor: options.flatColor ?? FLAT,
    minSlope: options.minSlope ?? 0,
  });
  return { size, data };
}

/** Every pixel of a rendered image, decoded. */
function pixels({ size, data }: Image) {
  const result: { x: number; y: number; value: Pixel }[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      result.push({ x, y, value: pixel(data, size, x, y) });
    }
  }
  return result;
}

/** Descriptions of the pixels that are not within `tolerance` degrees of `expected(x, y)`, or that are not colored. */
function aspectMismatches(
  image: Image,
  expected: (x: number, y: number) => number | undefined,
  tolerance: number,
): string[] {
  const failures: string[] = [];
  for (const { x, y, value } of pixels(image)) {
    const want = expected(x, y);
    if (want === undefined) continue;
    if (typeof value !== "number" || angleDiff(value, want) > tolerance) {
      failures.push(`(${x}, ${y}): expected ${want} got ${value}`);
    }
  }
  return failures.slice(0, 10);
}

/** The tile row at zoom `z` that contains `latitude`, and how far down the tile that latitude is. */
function tileRowAt(latitude: number, z: number) {
  const rad = (latitude * Math.PI) / 180;
  const row = ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** z;
  return { y: Math.floor(row), fraction: row - Math.floor(row) };
}

/** Bilinear interpolation of a grid without unknown values, at grid pixel coordinates (integers are centers). */
function sampleGrid(grid: GradientGrid, x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const a = gradientAt(grid, x0, y0);
  const b = gradientAt(grid, x0 + 1, y0);
  const c = gradientAt(grid, x0, y0 + 1);
  const d = gradientAt(grid, x0 + 1, y0 + 1);
  const lerp = (p: number, q: number, t: number) => p + (q - p) * t;
  return {
    gx: lerp(lerp(a.gx, b.gx, fx), lerp(c.gx, d.gx, fx), fy),
    gy: lerp(lerp(a.gy, b.gy, fx), lerp(c.gy, d.gy, fx), fy),
  };
}

/** A tile covering a big DEM with bounds checks, so its gradients can be compared to the tiles cut out of it. */
function wholeTile(data: Float32Array, size: number): HeightTile {
  return new HeightTile(size, size, (x, y) =>
    x >= 0 && y >= 0 && x < size && y < size ? data[y * size + x] : NaN,
  );
}

/** Cuts a `size` x `size` DEM into `tileSize` tiles, indexed `[row][column]`. */
function cutTiles(data: Float32Array, size: number, tileSize: number) {
  const count = size / tileSize;
  const tiles: HeightTile[][] = [];
  for (let ty = 0; ty < count; ty++) {
    const row: HeightTile[] = [];
    for (let tx = 0; tx < count; tx++) {
      const tileData = new Float32Array(tileSize * tileSize);
      for (let y = 0; y < tileSize; y++) {
        for (let x = 0; x < tileSize; x++) {
          tileData[y * tileSize + x] =
            data[(ty * tileSize + y) * size + tx * tileSize + x];
        }
      }
      row.push(
        HeightTile.fromRawDem({
          width: tileSize,
          height: tileSize,
          data: tileData,
        }),
      );
    }
    tiles.push(row);
  }
  return tiles;
}

function bigDem(size: number, f: (x: number, y: number) => number) {
  const data = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      data[y * size + x] = f(x, y);
    }
  }
  return data;
}

/** Smooth rolling hills, within the valid elevation range for any reasonable size. */
function hills(x: number, y: number): number {
  return (
    2000 +
    300 * Math.sin(x / 6) +
    250 * Math.cos(y / 7) +
    100 * Math.sin((x + y) / 5) +
    40 * Math.cos((x - 2 * y) / 3)
  );
}

describe("aspectDegrees", () => {
  test.each([
    [-1, 0, 90],
    [0, 1, 0],
    [1, 0, 270],
    [0, -1, 180],
    [-1, 1, 45],
    [-1, -1, 135],
    [1, -1, 225],
    [1, 1, 315],
    [-Math.sqrt(3), 1, 60],
  ])("gx=%p gy=%p faces %p", (gx, gy, expected) => {
    expect(aspectDegrees(gx, gy)).toBeCloseTo(expected, 10);
  });

  test("matches the facing direction of a plane all around the circle", () => {
    for (let aspect = 0; aspect < 360; aspect += 0.7) {
      const rad = (aspect * Math.PI) / 180;
      // a plane facing `aspect` has gradient (-sin, cos) in (east, south) coordinates
      expect(aspectDegrees(-3 * Math.sin(rad), 3 * Math.cos(rad))).toBeCloseTo(
        aspect,
        9,
      );
    }
  });

  test("returns positive zero, never -0 or 360", () => {
    expect(Object.is(aspectDegrees(0, 1), 0)).toBe(true);
    expect(Object.is(aspectDegrees(-0, 1), 0)).toBe(true);
    expect(Object.is(aspectDegrees(0, 0), 0)).toBe(true);
    // atan2 of a tiny negative angle is so close to 0 that adding 360 rounds to exactly 360
    expect(Object.is(aspectDegrees(1e-20, 1), 0)).toBe(true);
    expect(Object.is(aspectDegrees(1e-300, 5), 0)).toBe(true);
    expect(aspectDegrees(-1e-20, 1)).toBeGreaterThanOrEqual(0);
    expect(aspectDegrees(1e-13, 1)).toBeLessThan(360);
  });

  test("is always in [0, 360)", () => {
    const values = [0, -0, 1e-300, -1e-300, 1e-20, -1e-20, 1, -1, 1e20, -1e20];
    for (const gx of values) {
      for (const gy of values) {
        const result = aspectDegrees(gx, gy);
        expect(result).toBeGreaterThanOrEqual(0);
        expect(result).toBeLessThan(360);
      }
    }
    let seed = 1;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    };
    for (let i = 0; i < 10000; i++) {
      const result = aspectDegrees(random() * 10 ** (i % 7), random());
      expect(result >= 0 && result < 360).toBe(true);
    }
  });

  test("unknown gradient", () => {
    expect(aspectDegrees(NaN, 1)).toBeNaN();
    expect(aspectDegrees(1, NaN)).toBeNaN();
  });
});

describe("metersPerPixel", () => {
  test("zoom 0 at the equator", () => {
    expect(metersPerPixel(0, 0, 0.5, 256)).toBeCloseTo(156543.03, 1);
    expect(metersPerPixel(0, 0, 0.5, 512)).toBeCloseTo(156543.03 / 2, 1);
    expect(metersPerPixel(1, 0, 1, 256)).toBeCloseTo(156543.03 / 2, 1);
    expect(metersPerPixel(1, 1, 0, 256)).toBeCloseTo(156543.03 / 2, 1);
    expect(metersPerPixel(14, 8192, 0, 512)).toBeCloseTo(
      156543.03 / 2 ** 15,
      5,
    );
  });

  test("symmetric across the equator", () => {
    expect(metersPerPixel(3, 2, 0.25, 512)).toBeCloseTo(
      metersPerPixel(3, 5, 0.75, 512),
      6,
    );
    expect(metersPerPixel(10, 100, 0.1, 256)).toBeCloseTo(
      metersPerPixel(10, 923, 0.9, 256),
      6,
    );
  });

  test("scales with the cosine of latitude", () => {
    for (const latitude of [10, 45, 60, 80]) {
      const { y, fraction } = tileRowAt(latitude, 12);
      const equator = metersPerPixel(12, 2048, 0, 256);
      expect(metersPerPixel(12, y, fraction, 256) / equator).toBeCloseTo(
        Math.cos((latitude * Math.PI) / 180),
        9,
      );
    }
    const { y, fraction } = tileRowAt(60, 14);
    expect(metersPerPixel(14, y, fraction, 512)).toBeCloseTo(
      156543.03 / 2 ** 15 / 2,
      4,
    );
  });

  test("decreases toward the poles", () => {
    let previous = 0;
    for (let row = 0; row <= 8; row++) {
      // from the north pole down to the equator
      const value = metersPerPixel(3, row >> 1, (row % 2) / 2, 256);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
  });
});

describe("computeGradients", () => {
  test("grid layout", () => {
    const tile = tileFromFunction(6, 4, plane(120, 5));
    const grid = computeGradients(tile);
    expect(grid.width).toBe(6);
    expect(grid.height).toBe(4);
    expect(grid.gx).toHaveLength(8 * 6);
    expect(grid.gy).toHaveLength(8 * 6);
    for (let y = -1; y <= 4; y++) {
      for (let x = -1; x <= 6; x++) {
        const { gx, gy } = gradientAt(grid, x, y);
        expect(aspectDegrees(gx, gy)).toBeCloseTo(120, 3);
        expect(Math.hypot(gx, gy)).toBeCloseTo(5, 3);
      }
    }
  });

  test("reads each elevation exactly once", () => {
    const calls = new Map<string, number>();
    const inner = tileFromFunction(5, 3, plane(10, 1));
    const tile = new HeightTile(5, 3, (x, y) => {
      const key = `${x},${y}`;
      calls.set(key, (calls.get(key) ?? 0) + 1);
      return inner.get(x, y);
    });
    computeGradients(tile);
    const expected = new Map<string, number>();
    for (let y = -2; y <= 4; y++) {
      for (let x = -2; x <= 6; x++) {
        expected.set(`${x},${y}`, 1);
      }
    }
    expect(calls).toEqual(expected);
  });

  /** A 1x1 tile whose 3x3 window is `window`, NaN outside it. */
  function windowTile(window: number[][]) {
    return new HeightTile(1, 1, (x, y) => window[y + 1]?.[x + 1] ?? NaN);
  }
  /** The gradient at the single pixel of a 1x1 tile */
  const center = (grid: GradientGrid) => gradientAt(grid, 0, 0);

  test("Horn's method on a hand computed example", () => {
    const grid = computeGradients(
      windowTile([
        [1, 2, 4],
        [2, 5, 7],
        [6, 8, 9],
      ]),
    );
    // gx = ((4 + 2*7 + 9) - (1 + 2*2 + 6)) / 8 = (27 - 11) / 8
    // gy = ((6 + 2*8 + 9) - (1 + 2*2 + 4)) / 8 = (31 - 9) / 8
    expect(center(grid)).toEqual({ gx: 2, gy: 2.75 });
  });

  test.each([
    // [row, column, gx, gy]: the weight of each cell of the window
    [0, 0, -1 / 8, -1 / 8],
    [0, 1, 0, -2 / 8],
    [0, 2, 1 / 8, -1 / 8],
    [1, 0, -2 / 8, 0],
    [1, 2, 2 / 8, 0],
    [2, 0, -1 / 8, 1 / 8],
    [2, 1, 0, 2 / 8],
    [2, 2, 1 / 8, 1 / 8],
  ])("Horn weight of window cell row=%p col=%p", (row, col, gx, gy) => {
    const window = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    window[row][col] = 1;
    const result = center(computeGradients(windowTile(window)));
    expect(result.gx).toBeCloseTo(gx, 12);
    expect(result.gy).toBeCloseTo(gy, 12);
  });

  test("the center elevation does not affect the gradient", () => {
    const window = [
      [0, 0, 0],
      [0, 1000, 0],
      [0, 0, 0],
    ];
    expect(center(computeGradients(windowTile(window)))).toEqual({
      gx: 0,
      gy: 0,
    });
  });

  test("NaN neighbor is replaced with its reflection through the center", () => {
    const grid = computeGradients(
      windowTile([
        [1, 2, NaN],
        [2, 5, 7],
        [3, 8, 9],
      ]),
    );
    // c = 2 * 5 - g = 7: gx = ((7 + 14 + 9) - (1 + 4 + 3)) / 8, gy = ((3 + 16 + 9) - (1 + 4 + 7)) / 8
    expect(center(grid)).toEqual({ gx: 22 / 8, gy: 16 / 8 });
  });

  test.each([
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 0],
    [1, 2],
    [2, 0],
    [2, 1],
    [2, 2],
  ])(
    "a plane keeps its exact gradient with NaN window cell row=%p col=%p",
    (row, col) => {
      // dz/dx = 3, dz/dy = -5
      const window = [0, 1, 2].map((y) =>
        [0, 1, 2].map((x) => 100 + 3 * x - 5 * y),
      );
      window[row][col] = NaN;
      expect(center(computeGradients(windowTile(window)))).toEqual({
        gx: 3,
        gy: -5,
      });
    },
  );

  test("a plane keeps its exact gradient with a NaN column or row", () => {
    const f = (x: number, y: number) => 100 + 3 * x - 5 * y;
    for (const unknown of [
      (x: number) => x === 1,
      (x: number) => x === -1,
      (_: number, y: number) => y === -1,
      (_: number, y: number) => y === 1,
    ]) {
      const tile = new HeightTile(1, 1, (x, y) =>
        Math.abs(x) <= 1 && Math.abs(y) <= 1 && !unknown(x, y) ? f(x, y) : NaN,
      );
      expect(center(computeGradients(tile))).toEqual({ gx: 3, gy: -5 });
    }
  });

  test("NaN neighbors on both sides of the center are replaced with the center elevation", () => {
    const grid = computeGradients(
      windowTile([
        [NaN, 2, 4],
        [2, 5, 7],
        [6, 8, NaN],
      ]),
    );
    // a = i = 5: gx = ((4 + 14 + 5) - (5 + 4 + 6)) / 8, gy = ((6 + 16 + 5) - (5 + 4 + 4)) / 8
    expect(center(grid)).toEqual({ gx: 1, gy: 14 / 8 });
  });

  test("NaN center gives a NaN gradient", () => {
    const grid = computeGradients(
      windowTile([
        [1, 2, 4],
        [2, NaN, 7],
        [6, 8, 9],
      ]),
    );
    expect(center(grid).gx).toBeNaN();
    expect(center(grid).gy).toBeNaN();
  });

  test("border pixels use the neighboring tiles", () => {
    const tile = tileFromFunction(4, 4, (x, y) => 100 + x * x + 3 * y);
    const grid = computeGradients(tile);
    // for a function quadratic in x, Horn's gx is exactly the derivative at the pixel: 2x
    for (let y = -1; y <= 4; y++) {
      for (let x = -1; x <= 4; x++) {
        expect(gradientAt(grid, x, y)).toEqual({ gx: 2 * x, gy: 3 });
      }
    }
  });
});

describe("planes", () => {
  test.each(DIRECTIONS)(
    "gradients of a plane facing %p degrees, including the border",
    (aspect) => {
      const grid = computeGradients(tileFromFunction(8, 8, plane(aspect, 10)));
      for (let y = -1; y <= 8; y++) {
        for (let x = -1; x <= 8; x++) {
          const { gx, gy } = gradientAt(grid, x, y);
          expect(angleDiff(aspectDegrees(gx, gy), aspect)).toBeLessThan(0.01);
          expect(Math.hypot(gx, gy)).toBeCloseTo(10, 3);
        }
      }
    },
  );

  test.each(DIRECTIONS)("render a plane facing %p degrees", (aspect) => {
    const grid = computeGradients(tileFromFunction(8, 8, plane(aspect, 10)));
    // 8: no interpolation, 32 and 24: upsampled, 11: not a whole multiple
    for (const outputSize of [8, 32, 24, 11]) {
      const image = render(grid, { outputSize, minSlope: 1 });
      expect(aspectMismatches(image, () => aspect, 0.06)).toEqual([]);
    }
  });

  test("rectangular gradient grid", () => {
    const grid = computeGradients(tileFromFunction(8, 4, plane(250, 10)));
    const image = render(grid, { outputSize: 16 });
    expect(aspectMismatches(image, () => 250, 0.06)).toEqual([]);
  });

  test("tile split out of a lower zoom DEM tile", () => {
    // overzoomed: 4x4 tiles split out of 16x16 DEM tiles, at the corner of one DEM tile so that neighbors come from
    // 4 different DEM tiles
    const dem = bigDem(48, plane(160, 8, 2000));
    const demTiles = cutTiles(dem, 48, 16);
    const neighbors: HeightTile[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const sx = 7 + dx;
        const sy = 4 + dy;
        neighbors.push(
          demTiles[Math.floor(sy / 4)][Math.floor(sx / 4)].split(
            2,
            sx % 4,
            sy % 4,
          ),
        );
      }
    }
    const tile = HeightTile.combineNeighbors(neighbors)!;
    expect(tile.width).toBe(4);
    const grid = computeGradients(tile);
    const reference = computeGradients(wholeTile(dem, 48));
    for (let y = -1; y <= 4; y++) {
      for (let x = -1; x <= 4; x++) {
        expect(gradientAt(grid, x, y)).toEqual(
          gradientAt(reference, x + 28, y + 16),
        );
      }
    }
    const image = render(grid, { outputSize: 16, z: 16, y: 32768 });
    expect(aspectMismatches(image, () => 160, 0.06)).toEqual([]);
  });
});

describe("flat ground and minSlope", () => {
  const size = 16;
  const equatorMpp = metersPerPixel(EQUATOR.z, EQUATOR.y, 0.5, size);
  const latitude60 = tileRowAt(60, EQUATOR.z).y;
  const mpp60 = metersPerPixel(EQUATOR.z, latitude60, 0.5, size);
  /** Rise per pixel of a slope of `degrees` where pixels are `mpp` meters. */
  const riseFor = (degrees: number, mpp: number) =>
    Math.tan((degrees * Math.PI) / 180) * mpp;

  function render16(
    f: (x: number, y: number) => number,
    options: Parameters<typeof render>[1] = {},
  ) {
    return render(tileFromFunction(size, size, f), options);
  }
  const allPixels = (image: Image) =>
    new Set(
      pixels(image).map(({ value }) =>
        typeof value === "number" ? "colored" : value,
      ),
    );

  test("test setup: latitudes", () => {
    expect(equatorMpp).toBeCloseTo(152.87, 2);
    expect(mpp60 / equatorMpp).toBeCloseTo(0.5, 3);
  });

  test("flat plane is flat at any minSlope and output size", () => {
    for (const minSlope of [0, 1, 5]) {
      for (const outputSize of [16, 64, 40]) {
        const image = render16(() => 100, { minSlope, outputSize });
        expect(allPixels(image)).toEqual(new Set(["flat"]));
      }
    }
  });

  test("flatColor is written exactly, not premultiplied", () => {
    const { data } = render16(() => 100, { flatColor: [10, 20, 30, 40] });
    expect(Array.from(data.subarray(0, 8))).toEqual([
      10, 20, 30, 40, 10, 20, 30, 40,
    ]);
    const transparent = render16(() => 100, { flatColor: [0, 0, 0, 0] });
    expect(transparent.data.every((v) => v === 0)).toBe(true);
  });

  test.each([16, 64])(
    "minSlope uses real meters at the equator, output size %p",
    (outputSize) => {
      const options = { minSlope: 1, outputSize };
      for (const aspect of [0, 70, 225]) {
        const steep = render16(plane(aspect, riseFor(2, equatorMpp)), options);
        expect(aspectMismatches(steep, () => aspect, 0.06)).toEqual([]);
        const justSteep = riseFor(1.05, equatorMpp);
        expect(allPixels(render16(plane(aspect, justSteep), options))).toEqual(
          new Set(["colored"]),
        );
        const justFlat = riseFor(0.95, equatorMpp);
        expect(allPixels(render16(plane(aspect, justFlat), options))).toEqual(
          new Set(["flat"]),
        );
        const gentle = riseFor(0.5, equatorMpp);
        expect(allPixels(render16(plane(aspect, gentle), options))).toEqual(
          new Set(["flat"]),
        );
      }
    },
  );

  test("minSlope depends on latitude", () => {
    const at60 = { z: EQUATOR.z, y: latitude60, minSlope: 1 };
    // 2 meters per pixel is 0.75 degrees at the equator but 1.5 degrees at 60 degrees north, where pixels are half
    // as wide
    expect(allPixels(render16(plane(30, 2), { minSlope: 1 }))).toEqual(
      new Set(["flat"]),
    );
    expect(allPixels(render16(plane(30, 2), at60))).toEqual(
      new Set(["colored"]),
    );
    expect(allPixels(render16(plane(30, riseFor(2, mpp60)), at60))).toEqual(
      new Set(["colored"]),
    );
    expect(allPixels(render16(plane(30, riseFor(0.5, mpp60)), at60))).toEqual(
      new Set(["flat"]),
    );
    // southern hemisphere
    const at60South = { ...at60, y: 2 ** EQUATOR.z - 1 - latitude60 };
    expect(allPixels(render16(plane(30, 2), at60South))).toEqual(
      new Set(["colored"]),
    );
  });

  test.each([16, 48])(
    "latitude changes within a tile at low zoom, output size %p",
    (outputSize) => {
      // zoom 2 row 0 spans latitude 85 to 66.5, so pixels at the bottom are over 4 times as wide as at the top
      const options = { z: 2, y: 0, minSlope: 0.1, outputSize };
      const top = riseFor(0.1, metersPerPixel(2, 0, 0.5 / size, size));
      const bottom = riseFor(0.1, metersPerPixel(2, 0, 1 - 0.5 / size, size));
      expect(top).toBeLessThan(150);
      expect(bottom).toBeGreaterThan(300);
      const image = render16((x) => 1000 - 200 * (x - 8), options);
      const rows: Pixel[] = [];
      for (let y = 0; y < outputSize; y++) {
        const row = new Set<Pixel>();
        for (let x = 0; x < outputSize; x++) {
          const value = pixel(image.data, outputSize, x, y);
          row.add(typeof value === "number" ? Math.round(value) : value);
        }
        expect(row.size).toBe(1);
        rows.push([...row][0]);
      }
      expect(rows[0]).toBe(90);
      expect(rows[outputSize - 1]).toBe("flat");
      // once rows are flat, they stay flat going south
      const firstFlat = rows.indexOf("flat");
      expect(rows.slice(firstFlat).every((row) => row === "flat")).toBe(true);
      expect(rows.slice(0, firstFlat).every((row) => row === 90)).toBe(true);
    },
  );

  test("minSlope 0 only treats perfectly flat ground as flat", () => {
    for (const outputSize of [16, 64]) {
      expect(
        allPixels(render16(() => 100, { minSlope: 0, outputSize })),
      ).toEqual(new Set(["flat"]));
      const tiny = render16(plane(300, 0.001, 0), { minSlope: 0, outputSize });
      expect(aspectMismatches(tiny, () => 300, 0.5)).toEqual([]);
    }
  });

  test("a flat area within a slope", () => {
    // flat for x <= 8, sloping down to the east beyond: x = 8 is the first pixel whose window reaches the slope
    const image = render16((x) => 1000 - 10 * Math.max(0, x - 8), {
      minSlope: 0,
    });
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        expect(pixel(image.data, size, x, y)).toBe(x < 8 ? "flat" : 90.05);
      }
    }
  });

  test("minSlope of 90 or more treats everything as flat", () => {
    expect(allPixels(render16(plane(45, 500), { minSlope: 90 }))).toEqual(
      new Set(["flat"]),
    );
  });
});

describe("unknown elevations", () => {
  test("NaN center is transparent, its neighbors still have an aspect", () => {
    const f = plane(90, 10);
    const tile = tileFromFunction(8, 8, (x, y) =>
      x === 3 && y === 3 ? NaN : f(x, y),
    );
    const grid = computeGradients(tile);
    expect(gradientAt(grid, 3, 3).gx).toBeNaN();
    expect(gradientAt(grid, 3, 3).gy).toBeNaN();
    const image = render(grid, { minSlope: 1 });
    expect(pixel(image.data, 8, 3, 3)).toBe("transparent");
    const touching = (x: number, y: number) =>
      Math.abs(x - 3) <= 1 && Math.abs(y - 3) <= 1;
    expect(
      aspectMismatches(
        image,
        (x, y) => (touching(x, y) ? undefined : 90),
        0.06,
      ),
    ).toEqual([]);
    expect(
      aspectMismatches(
        image,
        (x, y) => (touching(x, y) && (x !== 3 || y !== 3) ? 90 : undefined),
        10,
      ),
    ).toEqual([]);
  });

  test.each([5, 2, 8])("missing neighbor tile %p", (missing) => {
    // 5 = east, 2 = northeast, 8 = southeast
    const grid = computeGradients(
      tileFromFunction(8, 8, plane(30, 10), [missing]),
    );
    for (let y = -1; y <= 8; y++) {
      for (let x = -1; x <= 8; x++) {
        const { gx, gy } = gradientAt(grid, x, y);
        const inMissingTile =
          x === 8 &&
          (missing === 5 ? y >= 0 && y < 8 : missing === 2 ? y < 0 : y >= 8);
        if (inMissingTile) {
          expect(gx).toBeNaN();
          continue;
        }
        expect(gx).not.toBeNaN();
        expect(gy).not.toBeNaN();
        // pixels next to the missing tile reflect their known neighbors through the center, which is exact on a plane
        expect(angleDiff(aspectDegrees(gx, gy), 30)).toBeLessThan(0.01);
      }
    }
    for (const outputSize of [8, 32]) {
      const image = render(grid, { outputSize, minSlope: 1 });
      expect(aspectMismatches(image, () => 30, 0.06)).toEqual([]);
    }
  });

  test("the slope does not weaken next to a missing neighbor tile", () => {
    // a slope just steeper than minSlope must not become flat at the edge of the tile
    const size = 8;
    const mpp = metersPerPixel(EQUATOR.z, EQUATOR.y, 0.5, size);
    const rise = Math.tan((1.03 * Math.PI) / 180) * mpp;
    for (const missing of [[5], [1, 2, 0]]) {
      const grid = computeGradients(
        tileFromFunction(size, size, plane(120, rise), missing),
      );
      for (const outputSize of [8, 32]) {
        const image = render(grid, { outputSize, minSlope: 1 });
        expect(aspectMismatches(image, () => 120, 0.06)).toEqual([]);
      }
    }
  });

  test("tile with no known elevations is transparent", () => {
    const tile = tileFromFunction(8, 8, () => -20000);
    for (const outputSize of [8, 32]) {
      const image = render(tile, { outputSize, minSlope: 1 });
      expect(image.data.every((v) => v === 0)).toBe(true);
    }
  });

  test("NaN region under interpolation", () => {
    const f = plane(135, 10);
    const hole = (x: number, y: number) => x >= 4 && x <= 5 && y >= 4 && y <= 5;
    const tile = tileFromFunction(16, 16, (x, y) =>
      hole(x, y) ? NaN : f(x, y),
    );
    const image = render(tile, { outputSize: 64 });
    // output pixel x samples grid x (x + 0.5) / 4 - 0.5, which is between 4 and 5 for x from 18 to 21
    for (const { x, y, value } of pixels(image)) {
      const inHole = x >= 18 && x <= 21 && y >= 18 && y <= 21;
      expect([x, y, value === "transparent"]).toEqual([x, y, inHole]);
    }
    // away from pixels whose gradient touched the hole, the aspect is exact
    const nearHole = (x: number, y: number) =>
      x >= 10 && x <= 29 && y >= 10 && y <= 29;
    expect(
      aspectMismatches(
        image,
        (x, y) => (nearHole(x, y) ? undefined : 135),
        0.06,
      ),
    ).toEqual([]);
    expect(
      aspectMismatches(
        image,
        (x, y) =>
          nearHole(x, y) && !(x >= 18 && x <= 21 && y >= 18 && y <= 21)
            ? 135
            : undefined,
        15,
      ),
    ).toEqual([]);
  });

  test("weights are renormalized around unknown samples", () => {
    // Interpolating a plane gives the same aspect however the weights are scaled, so check the slope magnitude
    // through the flatness threshold: a slope just steeper than minSlope must stay steeper next to unknown pixels.
    const size = 8;
    const mpp = metersPerPixel(EQUATOR.z, EQUATOR.y, 0.5, size);
    const rise = Math.tan((1.03 * Math.PI) / 180) * mpp;
    const f = plane(60, rise);
    // a 2x2 hole, so that upsampled pixels inside it have no known samples, and a missing tile to the east
    const unknown = (x: number, y: number) =>
      (x >= 3 && x <= 4 && y >= 3 && y <= 4) || x === size;
    const grid = computeGradients(
      tileFromFunction(size, size, (x, y) => (unknown(x, y) ? NaN : f(x, y))),
    );
    // keep only the gradients of the plane, and the unknown pixels
    for (let y = -1; y <= size; y++) {
      for (let x = -1; x <= size; x++) {
        const i = (y + 1) * (size + 2) + (x + 1);
        const known = !Number.isNaN(grid.gx[i]);
        expect(known).toBe(!unknown(x, y));
        const rad = (60 * Math.PI) / 180;
        grid.gx[i] = known ? -rise * Math.sin(rad) : NaN;
        grid.gy[i] = known ? rise * Math.cos(rad) : NaN;
      }
    }
    for (const outputSize of [8, 32, 20]) {
      const image = render(grid, { outputSize, minSlope: 1 });
      const values = pixels(image).map(({ value }) =>
        typeof value === "number" ? "colored" : value,
      );
      expect(values).toContain("transparent");
      expect(values).not.toContain("flat");
      expect(
        aspectMismatches(
          image,
          (x, y) =>
            pixel(image.data, outputSize, x, y) === "transparent"
              ? undefined
              : 60,
          0.06,
        ),
      ).toEqual([]);
    }
  });

  test("output pixel exactly at the center of a NaN pixel is transparent", () => {
    const f = plane(200, 10);
    const tile = tileFromFunction(16, 16, (x, y) =>
      x === 4 && y === 4 ? NaN : f(x, y),
    );
    const grid = computeGradients(tile);
    // at 3x, output pixel 13 samples grid pixel (13 + 0.5) / 3 - 0.5 = 4 exactly
    const image = render(grid, { outputSize: 48 });
    for (const { x, y, value } of pixels(image)) {
      expect([x, y, value === "transparent"]).toEqual([
        x,
        y,
        x === 13 && y === 13,
      ]);
    }
    // at 4x no output pixel is at the center of a grid pixel, so the NaN pixel is filled in from its neighbors
    const upsampled = render(grid, { outputSize: 64 });
    expect(aspectMismatches(upsampled, () => 200, 15)).toEqual([]);
  });
});

describe("upsampling", () => {
  test("cone points away from its apex and varies smoothly", () => {
    const apex = { x: 7.3, y: 8.6 };
    const tile = tileFromFunction(
      16,
      16,
      (x, y) => 5000 - 20 * Math.hypot(x - apex.x, y - apex.y),
    );
    const image = render(tile, { outputSize: 64, minSlope: 1 });
    const aspects: (number | undefined)[][] = [];
    const failures: string[] = [];
    for (let oy = 0; oy < 64; oy++) {
      const row: (number | undefined)[] = [];
      for (let ox = 0; ox < 64; ox++) {
        const sx = (ox + 0.5) / 4 - 0.5;
        const sy = (oy + 0.5) / 4 - 0.5;
        const distance = Math.hypot(sx - apex.x, sy - apex.y);
        const value = pixel(image.data, 64, ox, oy);
        if (typeof value !== "number") {
          // right at the apex, gradients from opposite sides cancel out and the slope is flat
          if (value !== "flat" || distance > 0.5) {
            failures.push(`(${ox}, ${oy}) is ${value}`);
          }
          row.push(undefined);
          continue;
        }
        // Horn's 3x3 window smooths out the tip of the cone
        row.push(distance >= 3 ? value : undefined);
        // elevation drops away from the apex: the gradient points toward it
        const expected = aspectDegrees(-(sx - apex.x), -(sy - apex.y));
        if (distance >= 3 && angleDiff(value, expected) > 2) {
          failures.push(`(${ox}, ${oy}): expected ${expected} got ${value}`);
        }
      }
      aspects.push(row);
    }
    expect(failures.slice(0, 10)).toEqual([]);

    let maxStep = 0;
    let sawNorthWrap = false;
    for (let oy = 0; oy < 64; oy++) {
      for (let ox = 0; ox < 64; ox++) {
        const value = aspects[oy][ox];
        if (value === undefined) continue;
        for (const next of [aspects[oy][ox + 1], aspects[oy + 1]?.[ox]]) {
          if (next === undefined) continue;
          maxStep = Math.max(maxStep, angleDiff(value, next));
          if (Math.abs(value - next) > 180) sawNorthWrap = true;
        }
      }
    }
    // adjacent pixels at least 3 grid pixels (12 output pixels) from the apex are at most ~5 degrees apart
    expect(maxStep).toBeLessThan(6);
    // the image includes neighbors on both sides of north, which are still close together
    expect(sawNorthWrap).toBe(true);
  });

  test("interpolates the gradient vector, not the angle", () => {
    // Two columns of pixels facing 350 and 10 degrees: interpolating between them must give north (0), not south.
    const grid: GradientGrid = {
      width: 2,
      height: 1,
      gx: new Float32Array(4 * 3),
      gy: new Float32Array(4 * 3),
    };
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 2; x++) {
        const aspect = x <= 0 ? 350 : 10;
        const rad = (aspect * Math.PI) / 180;
        const i = (y + 1) * 4 + x + 1;
        grid.gx[i] = -Math.sin(rad);
        grid.gy[i] = Math.cos(rad);
      }
    }
    const image = render(grid, { outputSize: 4 });
    // output pixels sample x = -0.25, 0.25, 0.75, 1.25
    const row = [0, 1, 2, 3].map((x) => pixel(image.data, 4, x, 1));
    expect(angleDiff(row[0] as number, 350)).toBeLessThanOrEqual(0.06);
    expect(angleDiff(row[1] as number, 355)).toBeLessThanOrEqual(0.06);
    expect(angleDiff(row[2] as number, 5)).toBeLessThanOrEqual(0.06);
    expect(angleDiff(row[3] as number, 10)).toBeLessThanOrEqual(0.06);
  });
});

describe("seamless tiles", () => {
  const size = 16;
  const dem = bigDem(4 * size, hills);
  const tiles = cutTiles(dem, 4 * size, size);
  const neighborsOf = (tx: number, ty: number) => {
    const neighbors: (HeightTile | undefined)[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        neighbors.push(tiles[ty + dy]?.[tx + dx]);
      }
    }
    return HeightTile.combineNeighbors(neighbors)!;
  };
  const reference = computeGradients(wholeTile(dem, 4 * size));
  const a = { tx: 1, ty: 1, grid: computeGradients(neighborsOf(1, 1)) };
  const b = { tx: 2, ty: 1, grid: computeGradients(neighborsOf(2, 1)) };
  const c = { tx: 1, ty: 2, grid: computeGradients(neighborsOf(1, 2)) };

  test("test setup: elevations are valid", () => {
    expect(dem.every((v) => v > 1000 && v < 3000)).toBe(true);
  });

  test("adjacent gradient grids agree on shared samples", () => {
    for (let i = -1; i <= size; i++) {
      // a's last column and right border are b's left border and first column
      expect(gradientAt(a.grid, size - 1, i)).toEqual(
        gradientAt(b.grid, -1, i),
      );
      expect(gradientAt(a.grid, size, i)).toEqual(gradientAt(b.grid, 0, i));
      // a's last row and bottom border are c's top border and first row
      expect(gradientAt(a.grid, i, size - 1)).toEqual(
        gradientAt(c.grid, i, -1),
      );
      expect(gradientAt(a.grid, i, size)).toEqual(gradientAt(c.grid, i, 0));
    }
  });

  test("gradient grids match one computed over the whole DEM", () => {
    for (const { tx, ty, grid } of [a, b, c]) {
      for (let y = -1; y <= size; y++) {
        for (let x = -1; x <= size; x++) {
          expect(gradientAt(grid, x, y)).toEqual(
            gradientAt(reference, x + tx * size, y + ty * size),
          );
        }
      }
    }
  });

  test.each([16, 64, 40])(
    "rendered tiles sample one continuous field, output size %p",
    (outputSize) => {
      const images = [a, b, c].map(({ tx, ty, grid }) => {
        const image = render(grid, { outputSize, minSlope: 0 });
        const scale = size / outputSize;
        const expected = (ox: number, oy: number) => {
          const { gx, gy } = sampleGrid(
            reference,
            tx * size + (ox + 0.5) * scale - 0.5,
            ty * size + (oy + 0.5) * scale - 0.5,
          );
          return aspectDegrees(gx, gy);
        };
        expect(aspectMismatches(image, expected, 0.06)).toEqual([]);
        return image;
      });

      // the step across the seam is no bigger than steps between pixels within a tile
      const [imageA, imageB, imageC] = images;
      const at = (image: Image, x: number, y: number) =>
        pixel(image.data, outputSize, x, y) as number;
      let maxInside = 0;
      for (let y = 0; y < outputSize; y++) {
        for (let x = 0; x + 1 < outputSize; x++) {
          maxInside = Math.max(
            maxInside,
            angleDiff(at(imageA, x, y), at(imageA, x + 1, y)),
            angleDiff(at(imageA, y, x), at(imageA, y, x + 1)),
          );
        }
      }
      for (let i = 0; i < outputSize; i++) {
        const last = outputSize - 1;
        expect(
          angleDiff(at(imageA, last, i), at(imageB, 0, i)),
        ).toBeLessThanOrEqual(maxInside + 0.1);
        expect(
          angleDiff(at(imageA, i, last), at(imageC, i, 0)),
        ).toBeLessThanOrEqual(maxInside + 0.1);
      }
    },
  );
});

describe("color lookup table", () => {
  const quadrants = new Uint8ClampedArray([
    ...[255, 0, 0, 255],
    ...[0, 255, 0, 255],
    ...[0, 0, 255, 255],
    ...[255, 255, 0, 255],
  ]);
  const colorAt = (data: Uint8ClampedArray, i = 0) =>
    Array.from(data.subarray(i * 4, i * 4 + 4));

  test.each([
    [45, 0],
    [135, 1],
    [225, 2],
    [315, 3],
    [0, 0],
    [90, 1],
    [359.99, 3],
  ])("4 bins: aspect %p is bin %p", (aspect, bin) => {
    const { data } = render(tileFromFunction(4, 4, plane(aspect, 10)), {
      lut: quadrants,
    });
    expect(colorAt(data)).toEqual(colorAt(quadrants, bin));
  });

  test("1 bin colors everything that is not flat", () => {
    const { data } = render(tileFromFunction(4, 4, plane(123, 10)), {
      lut: new Uint8ClampedArray([9, 8, 7, 6]),
    });
    for (let i = 0; i < 16; i++) {
      expect(colorAt(data, i)).toEqual([9, 8, 7, 6]);
    }
  });

  test("lut views at any byte offset", () => {
    const tile = tileFromFunction(16, 16, hills);
    const expected = render(tile, { outputSize: 32 }).data;
    for (const offset of [1, 2, 3, 4, 8]) {
      const buffer = new ArrayBuffer(LUT.length + offset + 4);
      const lut = new Uint8ClampedArray(buffer, offset, LUT.length);
      lut.set(LUT);
      new Uint8Array(buffer).fill(99, 0, offset);
      new Uint8Array(buffer).fill(99, offset + LUT.length);
      expect(render(tile, { outputSize: 32, lut }).data).toEqual(expected);
      expect(render(tile, { outputSize: 16, lut }).data).toEqual(
        render(tile, { outputSize: 16 }).data,
      );
    }
  });

  test.each([
    // [bins, gx, gy, aspect]: a slope facing exactly along a bin boundary is in the bin that starts there
    [26, 0, -10, 180],
    [52, -10, 0, 90],
    [52, 10, 0, 270],
    [104, -10, 10, 45],
    [104, 10, 10, 315],
    [184, 10, -10, 225],
    [3600, -10, 0, 90],
  ])(
    "%p bins: gradient (%p, %p) facing exactly %p is in the bin starting there",
    (bins, gx, gy, aspect) => {
      expect(aspectDegrees(gx, gy)).toBe(aspect);
      const lut = makeLut(bins);
      const expected = (aspect * bins) / 360;
      expect(Number.isInteger(expected)).toBe(true);
      // elevation drops by -gx per pixel going east and -gy per pixel going south
      const tile = tileFromFunction(4, 4, (x, y) => 1000 + gx * x + gy * y);
      for (const outputSize of [4, 16, 10]) {
        const { data } = render(tile, { lut, outputSize });
        for (let i = 0; i < outputSize * outputSize; i++) {
          expect(data[i * 4] + data[i * 4 + 1] * 256).toBe(expected);
        }
      }
    },
  );

  test("lut length that is not a multiple of 4 ignores the extra bytes", () => {
    const lut = new Uint8ClampedArray([
      ...[10, 0, 0, 255],
      ...[20, 0, 0, 255],
      ...[99, 99],
    ]);
    // 2 bins: east (90) is in bin 0, west (270) in bin 1
    const east = render(tileFromFunction(4, 4, plane(90, 10)), { lut });
    expect(colorAt(east.data)).toEqual([10, 0, 0, 255]);
    const west = render(tileFromFunction(4, 4, plane(270, 10)), { lut });
    expect(colorAt(west.data)).toEqual([20, 0, 0, 255]);
  });

  test("invalid parameters", () => {
    const grid = computeGradients(tileFromFunction(4, 4, plane(0, 1)));
    expect(() => render(grid, { lut: new Uint8ClampedArray(3) })).toThrow(
      /lut/,
    );
    expect(() => render(grid, { outputSize: 0 })).toThrow(/outputSize/);
    expect(() => render(grid, { outputSize: 4.5 })).toThrow(/outputSize/);
    expect(() => render(grid, { outputSize: NaN })).toThrow(/outputSize/);
    // gradient arrays that do not match the size of the grid, which would otherwise silently render transparent
    expect(() => render({ ...grid, width: 5 })).toThrow(/gradients/);
    expect(() => render({ ...grid, height: 3 })).toThrow(/gradients/);
    expect(() => render({ ...grid, gy: grid.gy.subarray(1) })).toThrow(
      /gradients/,
    );
    expect(() => render({ ...grid, width: 3.5 }, { outputSize: 4 })).toThrow(
      /gradients/,
    );
  });

  test("does not modify its inputs and returns a new, exactly sized buffer", () => {
    const tile = tileFromFunction(8, 8, (x, y) =>
      x === 2 && y === 5 ? NaN : hills(x, y),
    );
    const grid = computeGradients(tile);
    const lut = makeLut(BINS);
    const flatColor: RGBA = [5, 6, 7, 8];
    const copies = {
      gx: grid.gx.slice(),
      gy: grid.gy.slice(),
      lut: lut.slice(),
      flatColor: [...flatColor],
    };
    for (const outputSize of [8, 24]) {
      const first = render(grid, { outputSize, lut, flatColor, minSlope: 3 });
      expect(first.data.byteOffset).toBe(0);
      expect(first.data.buffer.byteLength).toBe(outputSize * outputSize * 4);
      const second = render(grid, { outputSize, lut, flatColor, minSlope: 3 });
      expect(second.data.buffer).not.toBe(first.data.buffer);
      expect(second.data).toEqual(first.data);
    }
    expect(grid.gx).toEqual(copies.gx);
    expect(grid.gy).toEqual(copies.gy);
    expect(lut).toEqual(copies.lut);
    expect(flatColor).toEqual(copies.flatColor);
  });
});

describe("matches a direct implementation of the spec", () => {
  /** Horn's method, straight from the definition, reading elevations as many times as needed. */
  function referenceGradients(tile: HeightTile): GradientGrid {
    const { width, height } = tile;
    const stride = width + 2;
    const gx = new Float32Array(stride * (height + 2));
    const gy = new Float32Array(stride * (height + 2));
    // elevations are float32, like the DEM tiles they come from
    const get = (x: number, y: number) => Math.fround(tile.get(x, y));
    for (let y = -1; y <= height; y++) {
      for (let x = -1; x <= width; x++) {
        const index = (y + 1) * stride + (x + 1);
        const e = get(x, y);
        if (Number.isNaN(e)) {
          gx[index] = NaN;
          gy[index] = NaN;
          continue;
        }
        // an unknown neighbor is reflected through the center, or is the center when its opposite is unknown too
        const at = (dx: number, dy: number) => {
          const value = get(x + dx, y + dy);
          if (!Number.isNaN(value)) return value;
          const opposite = get(x - dx, y - dy);
          return Number.isNaN(opposite) ? e : 2 * e - opposite;
        };
        const [a, b, c] = [at(-1, -1), at(0, -1), at(1, -1)];
        const [d, f] = [at(-1, 0), at(1, 0)];
        const [g, h, i] = [at(-1, 1), at(0, 1), at(1, 1)];
        gx[index] = (c + 2 * f + i - (a + 2 * d + g)) / 8;
        gy[index] = (g + 2 * h + i - (a + 2 * b + c)) / 8;
      }
    }
    return { width, height, gx, gy };
  }

  /** Rendering, straight from the spec, with no fast paths. */
  function referenceRender(params: Parameters<typeof renderAspect>[0]) {
    const { gradients, z, y, outputSize: n, lut, flatColor, minSlope } = params;
    const { width, height } = gradients;
    const bins = Math.floor(lut.length / 4);
    const output = new Uint8ClampedArray(n * n * 4);
    const value = (data: Float32Array, x: number, y: number) =>
      data[(y + 1) * (width + 2) + (x + 1)];
    for (let oy = 0; oy < n; oy++) {
      const mpp = metersPerPixel(z, y, (oy + 0.5) / n, width);
      const threshold =
        minSlope >= 90
          ? Infinity
          : minSlope > 0
            ? Math.tan((minSlope * Math.PI) / 180) * mpp
            : 0;
      for (let ox = 0; ox < n; ox++) {
        const sx = ((ox + 0.5) * width) / n - 0.5;
        const sy = ((oy + 0.5) * height) / n - 0.5;
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;
        const corners: [number, number, number][] = [
          [x0, y0, (1 - fx) * (1 - fy)],
          [x0 + 1, y0, fx * (1 - fy)],
          [x0, y0 + 1, (1 - fx) * fy],
          [x0 + 1, y0 + 1, fx * fy],
        ];
        let sumX = 0;
        let sumY = 0;
        let sumW = 0;
        for (const [cx, cy, w] of corners) {
          const vx = value(gradients.gx, cx, cy);
          const vy = value(gradients.gy, cx, cy);
          if (Number.isNaN(vx) || Number.isNaN(vy)) continue;
          sumX += w * vx;
          sumY += w * vy;
          sumW += w;
        }
        if (sumW <= 0) continue;
        const dx = sumX / sumW;
        const dy = sumY / sumW;
        const flat =
          dx * dx + dy * dy < threshold * threshold || (dx === 0 && dy === 0);
        const color = flat
          ? flatColor
          : Array.from(
              lut
                .subarray(
                  Math.min(
                    bins - 1,
                    Math.floor((aspectDegrees(dx, dy) * bins) / 360),
                  ) * 4,
                )
                .subarray(0, 4),
            );
        output.set(color, (oy * n + ox) * 4);
      }
    }
    return output;
  }

  /** Deterministic pseudo-random numbers from 0 to 1. */
  function random(seed: number) {
    return () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
  }

  /** Index of the first differing element of two arrays, or -1. */
  function firstDifference(a: ArrayLike<number>, b: ArrayLike<number>) {
    if (a.length !== b.length) return -2;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return i;
    }
    return -1;
  }

  test.each(Array.from({ length: 60 }, (_, i) => i + 1))(
    "random terrain %p",
    (seed) => {
      const rand = random(seed);
      const int = (min: number, max: number) =>
        min + Math.floor(rand() * (max - min + 1));
      const width = int(1, 9);
      const height = seed % 4 === 0 ? int(1, 9) : width;
      // integer elevations often face exactly along a bin boundary (multiples of 45 degrees)
      const integers = seed % 2 === 0;
      const holes = seed % 3 === 0 ? 0.3 : seed % 3 === 1 ? 0.05 : 0;
      const elevations = new Map<string, number>();
      const tile = new HeightTile(width, height, (x, y) => {
        const key = `${x},${y}`;
        let value = elevations.get(key);
        if (value === undefined) {
          value =
            rand() < holes
              ? NaN
              : integers
                ? 10 * int(0, 6)
                : Math.fround(100 + rand() * 50);
          elevations.set(key, value);
        }
        return value;
      });
      const reference = referenceGradients(tile);
      const gradients = computeGradients(tile);
      expect(firstDifference(gradients.gx, reference.gx)).toBe(-1);
      expect(firstDifference(gradients.gy, reference.gy)).toBe(-1);

      // bin counts where an aspect of exactly 45, 90, 180... is easy to round into the wrong bin
      const binChoices = [1, 3, 8, 26, 52, 104, 184, 360, 3600];
      const lut = makeLut(binChoices[int(0, binChoices.length - 1)]);
      for (const outputSize of [width, int(width, 4 * width + 3)]) {
        const params = {
          gradients,
          // mostly high zooms, where the slopes are steep enough to not all be flat
          z: seed % 5 === 0 ? int(0, 8) : int(12, 18),
          y: 0,
          outputSize,
          lut,
          flatColor: FLAT,
          minSlope: [0, 0, 0.5, 1, 3, 20][int(0, 5)],
        };
        params.y = int(0, 2 ** params.z - 1);
        expect([
          outputSize,
          firstDifference(renderAspect(params), referenceRender(params)),
        ]).toEqual([outputSize, -1]);
      }
    },
  );
});

describe("performance", () => {
  /** Median milliseconds of `fn` over a few runs, after warming up. */
  function time(fn: () => unknown): number {
    for (let i = 0; i < 3; i++) fn();
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const start = process.hrtime.bigint();
      fn();
      times.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    return times.sort((p, q) => p - q)[3];
  }

  test("renders a 512px tile quickly", () => {
    const tile = tileFromFunction(512, 512, (x, y) =>
      hills(x / 4, y / 4),
    ).materialize(2);
    const gradients512 = computeGradients(tile);
    const gradients256 = computeGradients(tile.split(1, 0, 1));
    const gradients128 = computeGradients(tile.split(2, 1, 1));
    const params = {
      z: 12,
      y: 1500,
      outputSize: 512,
      lut: LUT,
      flatColor: FLAT,
      minSlope: 1,
    };
    const timings = {
      gradients: time(() => computeGradients(tile)),
      render512: time(() =>
        renderAspect({ ...params, gradients: gradients512 }),
      ),
      render256: time(() =>
        renderAspect({ ...params, gradients: gradients256 }),
      ),
      render128: time(() =>
        renderAspect({ ...params, gradients: gradients128 }),
      ),
    };
    console.log(
      `aspect timings (median ms): ${Object.entries(timings)
        .map(([name, ms]) => `${name} ${ms.toFixed(2)}`)
        .join(", ")}`,
    );
    // generous bounds so this is not flaky on slow machines; typical times are a few ms
    for (const ms of Object.values(timings)) {
      expect(ms).toBeLessThan(250);
    }
  });
});
