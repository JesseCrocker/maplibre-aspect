import { HeightTile } from "./height-tile";
const initialTile = HeightTile.fromRawDem({
  width: 2,
  height: 2,
  data: Float32Array.from([0, 1, 2, 3]),
});

test("raw tile", () => {
  expect(initialTile.get(0, 0)).toBe(0);
  expect(initialTile.get(1, 0)).toBe(1);
  expect(initialTile.get(1, 1)).toBe(3);
});

test("split height tile", () => {
  const split = initialTile.split(1, 0, 0);
  expect(split.get(0, 0)).toBe(0);
  expect(split.width).toBe(1);
  const split2 = initialTile.split(1, 1, 1);
  expect(split2.get(0, 0)).toBe(3);
  expect(split2.width).toBe(1);
});

const neighbors: HeightTile[] = [];
for (let i = 0; i < 9; i++) {
  const row = Math.floor(i / 3);
  const start = i * 2 + row * 6;
  neighbors.push(
    HeightTile.fromRawDem({
      width: 2,
      height: 2,
      data: Float32Array.from([start, start + 1, start + 6, start + 7]),
    }),
  );
}

// 0  1  | 2  3  | 4  5
// 6  7  | 8  9  | 10 11
// ------ ------- ------
// 12 13 | 14 15 | 16 17
// 18 19 | 20 21 | 22 23
// ------ ------- ------
// 24 25 | 26 27 | 28 29
// 30 31 | 32 33 | 34 35
test("neighboring tiles", () => {
  const virtualTile = HeightTile.combineNeighbors(neighbors);
  expect(virtualTile?.get(-1, -1)).toBe(7);
  expect(virtualTile?.get(0, -1)).toBe(8);
  expect(virtualTile?.get(1, -1)).toBe(9);
  expect(virtualTile?.get(2, -1)).toBe(10);

  expect(virtualTile?.get(-1, 0)).toBe(13);
  expect(virtualTile?.get(0, 0)).toBe(14);
  expect(virtualTile?.get(1, 0)).toBe(15);
  expect(virtualTile?.get(2, 0)).toBe(16);

  expect(virtualTile?.get(-1, 2)).toBe(25);
  expect(virtualTile?.get(0, 2)).toBe(26);
  expect(virtualTile?.get(1, 2)).toBe(27);
  expect(virtualTile?.get(2, 2)).toBe(28);
});

test("materialize keeps values including the border", () => {
  const virtualTile = HeightTile.combineNeighbors(neighbors);
  const materialized = virtualTile?.materialize(1);
  expect(materialized).toMatchObject({ width: 2, height: 2 });
  for (let y = -1; y <= 2; y++) {
    for (let x = -1; x <= 2; x++) {
      expect(materialized?.get(x, y)).toBe(virtualTile?.get(x, y));
    }
  }
});

test("missing neighbor is NaN and missing center is undefined", () => {
  const withHole = [...neighbors];
  withHole[0] = undefined as any;
  const virtualTile = HeightTile.combineNeighbors(withHole);
  expect(virtualTile?.get(-1, -1)).toBeNaN();
  expect(virtualTile?.get(0, -1)).toBe(8);
  const noCenter = [...neighbors];
  noCenter[4] = undefined as any;
  expect(HeightTile.combineNeighbors(noCenter)).toBeUndefined();
});

test("invalid elevations become NaN", () => {
  const tile = HeightTile.fromRawDem({
    width: 2,
    height: 1,
    data: Float32Array.from([-20000, 100]),
  });
  expect(tile.get(0, 0)).toBeNaN();
  expect(tile.get(1, 0)).toBe(100);
});

describe("resample", () => {
  /** An 8x8 tile of the plane `10x + 100y + 1000`, where integers are pixel centers. */
  const planeTile = HeightTile.fromRawDem({
    width: 8,
    height: 8,
    data: Float32Array.from({ length: 64 }, (_, i) => {
      const x = i % 8;
      const y = Math.floor(i / 8);
      return 10 * x + 100 * y + 1000;
    }),
  });
  const plane = (x: number, y: number) => 10 * x + 100 * y + 1000;

  test.each([
    // [subz, subx, suby, width, height]
    [0, 0, 0, 8, 8],
    [0, 0, 0, 16, 16],
    [1, 1, 0, 4, 4],
    [2, 3, 3, 4, 4],
    [2, 0, 1, 3, 5],
    [3, 7, 0, 2, 2],
    [5, 31, 0, 1, 1],
  ])(
    "subz=%p subx=%p suby=%p at %px%p samples the plane at its pixel centers",
    (subz, subx, suby, width, height) => {
      const tile = planeTile.resample(subz, subx, suby, width, height);
      expect([tile.width, tile.height]).toEqual([width, height]);
      const scale = 2 ** subz;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          // up to half a pixel past the edge of the tile, the edge is extended linearly, which is exact on a plane
          const sx = ((subx + (x + 0.5) / width) * 8) / scale - 0.5;
          const sy = ((suby + (y + 0.5) / height) * 8) / scale - 0.5;
          expect(tile.get(x, y)).toBeCloseTo(plane(sx, sy), 9);
        }
      }
    },
  );

  test("at the same size it is the tile itself, and each pixel is the middle of the pixels under it", () => {
    const same = planeTile.resample(0, 0, 0, 8, 8);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        expect(same.get(x, y)).toBe(planeTile.get(x, y));
      }
    }
    // pixel (1, 1) of tile (1, 2) of a 4x4 grid is pixel (3, 5) of the tile
    expect(planeTile.resample(2, 1, 2, 2, 2).get(1, 1)).toBe(
      planeTile.get(3, 5),
    );
    // pixel (1, 1) of tile (1, 0) of a 2x2 grid covers pixels 6-7 and 2-3 of the tile
    expect(planeTile.resample(1, 1, 0, 2, 2).get(1, 1)).toBe(
      (planeTile.get(6, 2) +
        planeTile.get(7, 2) +
        planeTile.get(6, 3) +
        planeTile.get(7, 3)) /
        4,
    );
  });

  test("works for tile sizes that are not a power of two", () => {
    // 10 pixels split 4 ways is 2.5 pixels each, which split can not do
    const tile = HeightTile.fromRawDem({
      width: 10,
      height: 10,
      data: Float32Array.from({ length: 100 }, (_, i) => i % 10),
    }).resample(2, 1, 1, 5, 5);
    for (let x = 0; x < 5; x++) {
      expect(tile.get(x, 2)).toBeCloseTo(2.5 + x / 2 - 0.25, 9);
    }
  });

  test("leaves unknown elevations out and renormalizes the weights", () => {
    const tile = HeightTile.fromRawDem({
      width: 2,
      height: 2,
      data: Float32Array.from([10, NaN, 30, -20000]),
    });
    // the middle of the 4 pixels: only 10 and 30 are known, with equal weights
    expect(tile.resample(0, 0, 0, 1, 1).get(0, 0)).toBe(20);
    // a quarter of the way from the first pixel, which has 3 times the weight of the one below it
    expect(tile.resample(0, 0, 0, 4, 4).get(1, 1)).toBeCloseTo(15, 9);
    // samples closest to an unknown pixel do not reach past it to extrapolate from the others
    const unknown = HeightTile.fromRawDem({
      width: 2,
      height: 1,
      data: Float32Array.from([NaN, 50]),
    }).resample(0, 0, 0, 4, 1);
    expect(unknown.get(0, 0)).toBeNaN();
    expect(unknown.get(3, 0)).toBe(50);
  });

  test("is unknown outside of its bounds", () => {
    const tile = planeTile.resample(1, 0, 0, 4, 4);
    expect(tile.get(-1, 0)).toBeNaN();
    expect(tile.get(4, 0)).toBeNaN();
    expect(tile.get(0, -1)).toBeNaN();
    expect(tile.get(0, 4)).toBeNaN();
  });
});
