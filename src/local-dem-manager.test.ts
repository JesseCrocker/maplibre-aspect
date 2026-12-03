import { PNG } from "pngjs";
import { LocalDemManager } from "./local-dem-manager";
import { normalizeOptions } from "./options";
import { httpError } from "./utils";
import type { AspectPixels, DemTile, Encoding } from "./types";

const URL_PATTERN = "https://example.com/{z}/{x}/{y}.png";

function parseTileUrl(url: string): [number, number, number] {
  const [, z, x, y] = /(\d+)\/(\d+)\/(\d+)/.exec(url)!.map(Number);
  return [z, x, y];
}

interface FakeSourceOptions {
  /** Width and height of the DEM tiles */
  size: number;
  maxzoom: number;
  minzoom?: number;
  sparse?: boolean;
  encoding?: Encoding;
  /**
   * Elevation in meters at a point in global pixel coordinates of the DEM tiles at `maxzoom`, where integers are
   * pixel edges. Each DEM pixel is sampled at its center.
   */
  elevation: (u: number, v: number) => number;
  /** Whether the tileset has tile `z/x/y`; a request for any other tile gets a 404. */
  has?: (z: number, x: number, y: number) => boolean;
  /** Holds back the response for a tile until the returned promise resolves. */
  delay?: (url: string) => Promise<void> | undefined;
}

/** A `LocalDemManager` with a fake fetch and decoder that build DEM tiles from `elevation`. */
function fakeManager({
  size,
  maxzoom,
  minzoom,
  sparse = false,
  encoding = "terrarium",
  elevation,
  has = () => true,
  delay = () => undefined,
}: FakeSourceOptions) {
  const requested: string[] = [];
  const manager = new LocalDemManager({
    demUrlPattern: URL_PATTERN,
    cacheSize: 1000,
    encoding,
    maxzoom,
    minzoom,
    sparse,
    timeoutMs: 10_000,
    getTile: async (url) => {
      requested.push(url);
      await delay(url);
      const [z, x, y] = parseTileUrl(url);
      if (!has(z, x, y)) throw httpError(`Bad response: 404 for ${url}`, 404);
      return { data: new Blob([url]) };
    },
    decodeImage: async (blob): Promise<DemTile> => {
      const [z, x, y] = parseTileUrl(await blob.text());
      const scale = 2 ** (maxzoom - z);
      const data = new Float32Array(size * size);
      for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
          data[py * size + px] = elevation(
            (x * size + px + 0.5) * scale,
            (y * size + py + 0.5) * scale,
          );
        }
      }
      return { width: size, height: size, data };
    },
  });
  return { manager, requested };
}

/**
 * Options that color aspects from `center - 45` to `center + 45` degrees with red from 0 to 255, so that pixels
 * decode back to their aspect within about 0.2 degrees, and flat pixels blue.
 */
function aspectOptions(center: number, minSlope = 0) {
  return normalizeOptions({
    colors: {
      type: "ramp",
      stops: [
        [center - 45, "rgb(0,0,0)"],
        [center + 45, "rgb(255,0,0)"],
      ],
    },
    flatColor: "rgb(0,0,255)",
    minSlope,
  });
}

type Pixel = number | "flat" | "transparent";

/** The pixels of a tile rendered with `aspectOptions(center)`, decoded, as rows. */
function decodeAspects(pixels: AspectPixels, center: number): Pixel[][] {
  const rows: Pixel[][] = [];
  for (let y = 0; y < pixels.height; y++) {
    const row: Pixel[] = [];
    for (let x = 0; x < pixels.width; x++) {
      const i = (y * pixels.width + x) * 4;
      const [r, g, b, a] = pixels.data.subarray(i, i + 4);
      if (a === 0) {
        row.push("transparent");
      } else if (b === 255) {
        row.push("flat");
      } else if (g !== 0 || b !== 0 || a !== 255) {
        throw new Error(`unexpected color ${r},${g},${b},${a}`);
      } else {
        row.push(center - 45 + (r * 90) / 255);
      }
    }
    rows.push(row);
  }
  return rows;
}

/** Descriptions of the pixels that are not within `tolerance` degrees of `expected`. */
function mismatches(
  rows: Pixel[][],
  expected: number,
  tolerance: number,
): string[] {
  const failures: string[] = [];
  rows.forEach((row, y) =>
    row.forEach((value, x) => {
      if (typeof value !== "number" || Math.abs(value - expected) > tolerance) {
        failures.push(`(${x}, ${y}): ${value}`);
      }
    }),
  );
  return failures.slice(0, 10);
}

async function renderTile(
  manager: LocalDemManager,
  z: number,
  x: number,
  y: number,
  center: number,
  minSlope = 0,
) {
  const pixels = await manager.fetchAspectPixels(
    z,
    x,
    y,
    aspectOptions(center, minSlope),
    new AbortController(),
  );
  return { pixels, aspects: decodeAspects(pixels, center) };
}

/** Lets pending promise callbacks and fake fetches run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("sparse source with a neighbor missing at the center's zoom", () => {
  // 16px DEM tiles to z10, where only the tiles west of x = 300 exist; z9 also stops there, z8 and below are complete
  const SIZE = 16;
  const BOUNDARY = 300 * SIZE;
  const has = (z: number, x: number) =>
    z <= 8 || x * 2 ** (10 - z) < BOUNDARY / SIZE;
  const source = (elevation: FakeSourceOptions["elevation"]) => ({
    size: SIZE,
    maxzoom: 10,
    sparse: true,
    elevation,
  });

  test("the missing neighbor is filled in from the closest lower zoom that has it", async () => {
    // flat west of the coverage boundary, sloping down to the east past it, so the last column of the tile west of
    // the boundary only faces east when the neighbor east of it is known
    const kink = (u: number) =>
      u < BOUNDARY ? 1000 : 1000 - 30 * (u - BOUNDARY);
    const sparse = fakeManager({ ...source(kink), has });
    const complete = fakeManager(source(kink));
    for (const [z, x, y] of [
      [10, 299, 400],
      [11, 599, 801],
      [12, 1199, 1602],
    ]) {
      const expected = await renderTile(complete.manager, z, x, y, 90);
      const actual = await renderTile(sparse.manager, z, x, y, 90);
      expect([z, actual.pixels.width]).toEqual([z, SIZE]);
      // the last column faces east like it does when the tileset has every tile
      expect(actual.aspects.map((row) => row[SIZE - 1])).toEqual(
        expected.aspects.map((row) => row[SIZE - 1]),
      );
      expect(
        mismatches(
          actual.aspects.map((row) => [row[SIZE - 1]]),
          90,
          0.5,
        ),
      ).toEqual([]);
      expect(actual.aspects).toEqual(expected.aspects);
    }
    // it went down to z8, past the missing z9 tile
    expect(sparse.requested).toContain("https://example.com/9/150/200.png");
    expect(sparse.requested).toContain("https://example.com/8/75/100.png");
  });

  test("a plane has the same aspect up to the coverage boundary", async () => {
    // a plane facing southeast that drops 30m per DEM pixel east and south
    const { manager } = fakeManager({
      ...source((u, v) => -30 * (u - BOUNDARY) - 30 * (v - 400 * SIZE)),
      has,
    });
    for (const [z, x, y] of [
      [10, 299, 400],
      [10, 300, 400],
      [12, 1199, 1600],
      [12, 1200, 1600],
    ]) {
      const { aspects } = await renderTile(manager, z, x, y, 135);
      expect([z, x, mismatches(aspects, 135, 0.5)]).toEqual([z, x, []]);
    }
  });

  test("a smooth bowl has the same aspects on both sides of the coverage boundary as with every tile", async () => {
    // a bowl whose bottom is west of the boundary, so its slopes there face west
    const bowl = (u: number, v: number) =>
      1000 + ((u - BOUNDARY + 37) ** 2 + (v - 400 * SIZE - 5) ** 2) / 20;
    const sparse = fakeManager({ ...source(bowl), has });
    const complete = fakeManager(source(bowl));
    for (const x of [299, 300]) {
      const expected = await renderTile(complete.manager, 10, x, 400, 270);
      const actual = await renderTile(sparse.manager, 10, x, 400, 270);
      const failures: string[] = [];
      actual.aspects.forEach((row, py) =>
        row.forEach((value, px) => {
          const want = expected.aspects[py][px];
          if (
            typeof value !== "number" ||
            typeof want !== "number" ||
            Math.abs(value - want) > 1.5
          ) {
            failures.push(`(${px}, ${py}): ${value} instead of ${want}`);
          }
        }),
      );
      expect([x, failures.slice(0, 10)]).toEqual([x, []]);
    }
  });

  test("a gentle slope is not drawn flat next to the coverage boundary", async () => {
    // a 1.5 degree slope facing east next to the equator, with a minimum slope of 1 degree
    const metersPerPixel = (2 * Math.PI * 6378137) / (1024 * SIZE);
    const rise = Math.tan((1.5 * Math.PI) / 180) * metersPerPixel;
    const { manager } = fakeManager({
      ...source((u) => 2000 - rise * (u - BOUNDARY)),
      has,
    });
    for (const [z, x] of [
      [10, 299],
      [11, 599],
      [13, 2399],
    ]) {
      const y = 511 * 2 ** (z - 10) + 2 ** (z - 10) - 1;
      const { aspects } = await renderTile(manager, z, x, y, 90, 1);
      expect([z, mismatches(aspects, 90, 0.5)]).toEqual([z, []]);
    }
  });
});

test("the top and bottom rows of the world have the full slope", async () => {
  const { manager } = fakeManager({
    size: 16,
    maxzoom: 3,
    elevation: (u, v) => -30 * (u - 64) - 30 * (v - 64),
  });
  for (const y of [0, 7]) {
    const { aspects } = await renderTile(manager, 3, 3, y, 135);
    expect([y, mismatches(aspects, 135, 0.5)]).toEqual([y, []]);
  }
});

describe("DEM tiles whose size is not a power of two", () => {
  test.each([514, 258, 12, 10, 3])(
    "%p pixel tiles render at every zoom past the DEM maxzoom",
    async (size) => {
      const { manager } = fakeManager({
        size,
        maxzoom: 10,
        elevation: (u) => 1000 - (u - 300 * size),
      });
      for (let dz = 0; dz <= 4; dz++) {
        const scale = 2 ** dz;
        // the last tile split out of the DEM tile, which has the largest offset
        for (const [x, y] of [
          [300 * scale + scale - 1, 511 * scale + scale - 1],
          [300 * scale + (scale >> 1), 511 * scale],
        ]) {
          const { pixels, aspects } = await renderTile(
            manager,
            10 + dz,
            x,
            y,
            90,
          );
          expect([dz, x, y, pixels.width, pixels.height]).toEqual([
            dz,
            x,
            y,
            size,
            size,
          ]);
          expect([dz, x, y, mismatches(aspects, 90, 0.5)]).toEqual([
            dz,
            x,
            y,
            [],
          ]);
        }
      }
    },
  );

  test.each([514, 10])(
    "%p pixel tiles render where a sparse source falls back to a lower zoom",
    async (size) => {
      const { manager } = fakeManager({
        size,
        maxzoom: 10,
        sparse: true,
        // only z8 and below exist
        has: (z) => z <= 8,
        elevation: (u) => 1000 - (u - 300 * size) / 4,
      });
      for (let dz = 0; dz <= 2; dz++) {
        const scale = 2 ** dz;
        const { pixels, aspects } = await renderTile(
          manager,
          10 + dz,
          301 * scale + scale - 1,
          511 * scale,
          90,
        );
        expect([dz, pixels.width]).toEqual([dz, size]);
        expect([dz, mismatches(aspects, 90, 0.5)]).toEqual([dz, []]);
      }
    },
  );
});

test("sparse shared DEM tiles encode unknown elevations as the lowest value, like the tileset's own nodata", async () => {
  const { manager } = fakeManager({
    size: 16,
    maxzoom: 11,
    sparse: true,
    // only one z11 tile, east of the tile that is built
    has: (z, x) => z <= 10 || x === 600,
    // terrarium (0, 0, 0) nodata west of a line 8 pixels into tile 600
    elevation: (u) => (u < 600 * 16 + 8 ? -32768 : 50),
  });
  const response = await manager.fetchSharedDemTile(
    11,
    599,
    1000,
    new AbortController(),
  );
  expect(response.data.type).toBe("image/png");
  const png = PNG.sync.read(Buffer.from(await response.data.arrayBuffer()));
  expect([png.width, png.height]).toEqual([16, 16]);
  const colors = new Set<string>();
  for (let i = 0; i < png.data.length; i += 4) {
    colors.add(Array.from(png.data.subarray(i, i + 4)).join());
  }
  expect([...colors]).toEqual(["0,0,0,255"]);
});

test("an aborted sparse shared DEM request stops when a lower zoom tile it shares with another request arrives", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const { manager, requested } = fakeManager({
    size: 4,
    maxzoom: 14,
    sparse: true,
    has: (z) => z <= 12,
    elevation: () => 100,
    delay: (url) => (url.endsWith("/12/2048/2047.png") ? held : undefined),
  });
  // another request for the z12 tile keeps it loading after the shared DEM request is aborted
  const other = manager.fetchAndParseTile(
    12,
    2048,
    2047,
    new AbortController(),
  );
  const abortController = new AbortController();
  const result = manager.fetchSharedDemTile(
    14,
    2048 * 4,
    2047 * 4,
    abortController,
  );
  result.catch(() => {});
  await flush();
  // it is waiting for the z12 tile, after the z14 and z13 tiles were not found
  expect(requested).toEqual([
    "https://example.com/12/2048/2047.png",
    "https://example.com/14/8192/8188.png",
    "https://example.com/13/4096/4094.png",
  ]);
  abortController.abort();
  release();
  await other;
  await expect(result).rejects.toThrow(/abort/);
  await flush();
  // it did not go on to fetch the z12 tile's neighbors
  expect(requested).toHaveLength(3);
});
