import type { DemTile } from "./types";

const MIN_VALID_M = -12000;
const MAX_VALID_M = 9000;
function defaultIsValid(number: number): boolean {
  return !isNaN(number) && number >= MIN_VALID_M && number <= MAX_VALID_M;
}

/** A tile containing elevation values aligned to a grid. */
export class HeightTile {
  get: (x: number, y: number) => number;
  width: number;
  height: number;
  constructor(
    width: number,
    height: number,
    get: (x: number, y: number) => number,
  ) {
    this.get = get;
    this.width = width;
    this.height = height;
  }

  /** Construct a height tile from raw DEM pixel values */
  static fromRawDem(demTile: DemTile): HeightTile {
    const { width, height, data } = demTile;
    return new HeightTile(width, height, (x, y) => {
      // outside of the tile is unknown, rather than wrapping around to the next row
      if (x < 0 || x >= width || y < 0 || y >= height) return NaN;
      const value = data[y * width + x];
      return defaultIsValid(value) ? value : NaN;
    });
  }

  /**
   * Construct a height tile from a DEM tile plus it's 8 neighbors, so that
   * you can request `x` or `y` outside the bounds of the original tile.
   *
   * @param neighbors An array containing tiles: `[nw, n, ne, w, c, e, sw, s, se]`
   */
  static combineNeighbors(
    neighbors: (HeightTile | undefined)[],
  ): HeightTile | undefined {
    if (neighbors.length !== 9) {
      throw new Error("Must include a tile plus 8 neighbors");
    }
    const mainTile = neighbors[4];
    if (!mainTile) {
      return undefined;
    }
    const width = mainTile.width;
    const height = mainTile.height;
    return new HeightTile(width, height, (x, y) => {
      // only the 8 neighbors are known
      if (x < -width || x >= 2 * width || y < -height || y >= 2 * height) {
        return NaN;
      }
      let gridIdx = 0;
      if (y < 0) {
        y += height;
      } else if (y < height) {
        gridIdx += 3;
      } else {
        y -= height;
        gridIdx += 6;
      }
      if (x < 0) {
        x += width;
      } else if (x < width) {
        gridIdx += 1;
      } else {
        x -= width;
        gridIdx += 2;
      }
      const grid = neighbors[gridIdx];
      return grid ? grid.get(x, y) : NaN;
    });
  }

  /**
   * Splits this tile into a `1<<subz` x `1<<subz` grid and returns the tile at coordinates `subx, suby`.
   */
  split = (subz: number, subx: number, suby: number): HeightTile => {
    if (subz === 0) return this;
    const by = 1 << subz;
    const dx = (subx * this.width) / by;
    const dy = (suby * this.height) / by;
    return new HeightTile(this.width / by, this.height / by, (x, y) =>
      this.get(x + dx, y + dy),
    );
  };

  /**
   * A `width` x `height` tile covering tile `subx, suby` of a `1<<subz` x `1<<subz` grid over this tile, like
   * `split`, but with its own size: each of its pixels is bilinearly interpolated from this tile at the pixel's
   * center, so it works for any `subz` and any tile size, including fractions of a pixel of this tile.
   *
   * Within half a pixel of the edge of this tile, past the center of its outermost pixels, the elevations are
   * extended linearly from the two outermost pixels. Unknown (NaN) elevations are left out and the weights of the
   * known ones renormalized (without extending past the edge), giving NaN only when none of them carry any weight.
   * Outside of its own bounds the tile is unknown.
   */
  resample = (
    subz: number,
    subx: number,
    suby: number,
    width: number,
    height: number,
  ): HeightTile => {
    const scale = 2 ** subz;
    const sourceWidth = this.width;
    const sourceHeight = this.height;
    const get = this.get;
    return new HeightTile(width, height, (x, y) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return NaN;
      // position in this tile, where integers are pixel centers
      const sx = ((subx + (x + 0.5) / width) * sourceWidth) / scale - 0.5;
      const sy = ((suby + (y + 0.5) / height) * sourceHeight) / scale - 0.5;
      // the left and top of the 2x2 pixels to interpolate between, kept inside the tile so that positions past the
      // center of an edge pixel extend the line through the last two pixels
      const x0 = Math.max(0, Math.min(Math.floor(sx), sourceWidth - 2));
      const y0 = Math.max(0, Math.min(Math.floor(sy), sourceHeight - 2));
      const x1 = Math.min(x0 + 1, sourceWidth - 1);
      const y1 = Math.min(y0 + 1, sourceHeight - 1);
      const fx = x1 > x0 ? sx - x0 : 0;
      const fy = y1 > y0 ? sy - y0 : 0;
      const v00 = get(x0, y0);
      const v10 = get(x1, y0);
      const v01 = get(x0, y1);
      const v11 = get(x1, y1);
      const value =
        (1 - fy) * ((1 - fx) * v00 + fx * v10) +
        fy * ((1 - fx) * v01 + fx * v11);
      if (value === value) return value;
      // some of the 4 pixels are unknown: interpolate between the known ones, without extending past the edge
      const cx = Math.max(0, Math.min(1, fx));
      const cy = Math.max(0, Math.min(1, fy));
      let total = 0;
      let weight = 0;
      for (const [v, w] of [
        [v00, (1 - cx) * (1 - cy)],
        [v10, cx * (1 - cy)],
        [v01, (1 - cx) * cy],
        [v11, cx * cy],
      ]) {
        if (v === v && w > 0) {
          total += v * w;
          weight += w;
        }
      }
      return weight > 0 ? total / weight : NaN;
    });
  };

  /**
   * Precompute every value from `-buffer, -buffer` to `width + buffer, height + buffer` and serve them
   * out of a `Float32Array`. Until this method is called, all `get` requests are lazy and call all previous
   * methods in the chain up to the root DEM tile.
   */
  materialize = (buffer: number = 2): HeightTile => {
    const stride = this.width + 2 * buffer;
    const data = new Float32Array(stride * (this.height + 2 * buffer));
    let idx = 0;
    for (let y = -buffer; y < this.height + buffer; y++) {
      for (let x = -buffer; x < this.width + buffer; x++) {
        data[idx++] = this.get(x, y);
      }
    }
    return new HeightTile(
      this.width,
      this.height,
      (x, y) => data[(y + buffer) * stride + x + buffer],
    );
  };
}
