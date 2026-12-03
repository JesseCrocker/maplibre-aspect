import type { HeightTile } from "./height-tile";
import type { RGBA } from "./types";

const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6378137;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
// Calling a cached reference avoids looking up the global `Math` for every pixel, which is very slow in some
// environments such as node `vm` contexts used by test runners.
const atan2 = Math.atan2;

/**
 * Elevation gradient at the center of each pixel of a tile, plus a 1 pixel border on every side.
 *
 * The value for pixel `(x, y)`, for `x` and `y` from -1 to `width` / `height` inclusive, is at index
 * `(y + 1) * (width + 2) + (x + 1)`.
 *
 * Gradients are in elevation units (meters) per pixel of the grid. The border lets `renderAspect` interpolate up to
 * the very edge of the tile using the same samples as the neighboring tile, so adjacent tiles line up seamlessly.
 */
export interface GradientGrid {
  width: number;
  height: number;
  /** dz/dx: change in elevation per pixel going east (+x). NaN where the elevation is unknown. */
  gx: Float32Array;
  /** dz/dy: change in elevation per pixel going south (+y, down the image). NaN where the elevation is unknown. */
  gy: Float32Array;
}

/**
 * Computes the elevation gradient at every pixel of `tile` and a 1 pixel border with Horn's method. Reads
 * `tile.get(x, y)` for `x` and `y` from -2 to `width + 1` / `height + 1`. A NaN center gives a NaN gradient.
 *
 * Horn's method weighs the 3x3 window around each pixel
 *
 * ```
 * a b c
 * d e f
 * g h i
 * ```
 *
 * as `gx = ((c + 2f + i) - (a + 2d + g)) / 8` and `gy = ((g + 2h + i) - (a + 2b + c)) / 8`.
 *
 * A NaN neighbor is replaced with its point reflection through the center, `2e` minus the opposite neighbor
 * (`a`-`i`, `b`-`h`, `c`-`g`, `d`-`f`), or with the center elevation `e` when the opposite neighbor is NaN too. So
 * next to unknown elevations - a missing neighbor tile, the top and bottom edges of the world, or a nodata hole -
 * the gradient becomes a full strength one-sided difference, which is exact on a plane, instead of losing the
 * missing half of the window.
 *
 * Each elevation is read from `tile` exactly once, since `tile.get` may be an expensive chain of closures.
 *
 * `tile` must return correct elevations (or NaN) up to 2 pixels outside of its bounds. A tile from
 * `HeightTile.combineNeighbors` only reaches one tile width outside of its bounds, so it needs to be at least 2
 * pixels wide and tall.
 */
export function computeGradients(tile: HeightTile): GradientGrid {
  const width = tile.width;
  const height = tile.height;

  // Elevations for x from -2 to width + 1 and y from -2 to height + 1.
  const elevationStride = width + 4;
  const elevations = new Float32Array(elevationStride * (height + 4));
  let index = 0;
  for (let y = -2; y < height + 2; y++) {
    for (let x = -2; x < width + 2; x++) {
      elevations[index++] = tile.get(x, y);
    }
  }

  const stride = width + 2;
  const rows = height + 2;
  const gx = new Float32Array(stride * rows);
  const gy = new Float32Array(stride * rows);
  index = 0;
  for (let row = 0; row < rows; row++) {
    // Grid row `row` is pixel y = row - 1, whose window covers elevation rows `row` to `row + 2`. Likewise grid
    // column `col` covers elevation columns `col` to `col + 2`.
    let top = row * elevationStride;
    let middle = top + elevationStride;
    let bottom = middle + elevationStride;
    for (let col = 0; col < stride; col++, index++, top++, middle++, bottom++) {
      const e = elevations[middle + 1];
      // `v !== v` is a fast NaN check
      if (e !== e) {
        gx[index] = NaN;
        gy[index] = NaN;
        continue;
      }
      let a = elevations[top];
      let b = elevations[top + 1];
      let c = elevations[top + 2];
      let d = elevations[middle];
      let f = elevations[middle + 2];
      let g = elevations[bottom];
      let h = elevations[bottom + 1];
      let i = elevations[bottom + 2];
      // Replace an unknown neighbor with its reflection through the center, `2e` minus the opposite neighbor, or
      // with the center when the opposite is unknown too: then the second line sets the opposite to `2e - e = e`.
      if (a !== a) a = i === i ? 2 * e - i : e;
      if (i !== i) i = 2 * e - a;
      if (b !== b) b = h === h ? 2 * e - h : e;
      if (h !== h) h = 2 * e - b;
      if (c !== c) c = g === g ? 2 * e - g : e;
      if (g !== g) g = 2 * e - c;
      if (d !== d) d = f === f ? 2 * e - f : e;
      if (f !== f) f = 2 * e - d;
      gx[index] = (c + 2 * f + i - (a + 2 * d + g)) / 8;
      gy[index] = (g + 2 * h + i - (a + 2 * b + c)) / 8;
    }
  }
  return { width, height, gx, gy };
}

/**
 * The aspect of a slope with gradient `(gx, gy)` (see `GradientGrid`): compass degrees clockwise from north of
 * the direction the slope faces (downhill), from 0 (inclusive) to 360 (exclusive).
 *
 * The downhill direction is `(-gx, gy)` in (east, north) coordinates, since north is -y. For example elevation
 * decreasing to the east (`gx < 0`) faces east, 90, and elevation increasing to the south (`gy > 0`) faces north, 0.
 * A zero gradient gives 0 or 180 depending on the signs of the zeros; NaN gives NaN.
 */
export function aspectDegrees(gx: number, gy: number): number {
  const degrees = atan2(-gx, gy) * RAD_TO_DEG;
  if (degrees < 0) {
    const wrapped = degrees + 360;
    // a tiny negative angle rounds to exactly 360, which is north
    return wrapped < 360 ? wrapped : 0;
  }
  // `+ 0` turns -0 into 0
  return degrees + 0;
}

/**
 * Ground distance in meters covered by one pixel of a web mercator tile at zoom `z`, row `y`, that is
 * `pixelsPerTile` pixels across, at `rowFraction` (0 = top edge, 1 = bottom edge) of the way down the tile.
 */
export function metersPerPixel(
  z: number,
  y: number,
  rowFraction: number,
  pixelsPerTile: number,
): number {
  const tiles = 2 ** z;
  const latitude = Math.atan(
    Math.sinh(Math.PI * (1 - (2 * (y + rowFraction)) / tiles)),
  );
  return (EARTH_CIRCUMFERENCE_M * Math.cos(latitude)) / (tiles * pixelsPerTile);
}

export interface RenderAspectParams {
  gradients: GradientGrid;
  /** Zoom of the tile being rendered */
  z: number;
  /** Row of the tile being rendered, to compute latitude */
  y: number;
  /** Width and height of the output image, at least `gradients.width` */
  outputSize: number;
  /** Color lookup table from `buildColorLut`; the number of bins is `lut.length / 4` */
  lut: Uint8ClampedArray;
  /** Color for pixels whose slope is less than `minSlope` */
  flatColor: RGBA;
  /** Slope in degrees below which a pixel is flat */
  minSlope: number;
}

/**
 * Index of the color lookup table bin for gradient `(gx, gy)`:
 * `Math.min(bins - 1, Math.floor(aspect * bins / 360))`, the lookup that `buildColorLut` documents.
 */
function lutBin(gx: number, gy: number, bins: number, lastBin: number): number {
  // Multiply by `bins` then divide by 360, rather than multiplying by a precomputed `bins / 360`: that ratio is
  // rounded for most bin counts, which drops aspects exactly on a bin boundary into the bin before, for example
  // a slope facing exactly south (180) into bin 12 of 26 instead of 13. aspectDegrees is never negative so `| 0`
  // floors it.
  const bin = ((aspectDegrees(gx, gy) * bins) / 360) | 0;
  return bin < lastBin ? bin : lastBin;
}

/** A view of `lut` as one 32 bit integer per color, copying it when it is not aligned to 4 bytes. */
function lutAsUint32(lut: Uint8ClampedArray, bins: number): Uint32Array {
  if (lut.byteOffset % 4 === 0) {
    return new Uint32Array(lut.buffer, lut.byteOffset, bins);
  }
  const copy = new Uint32Array(bins);
  new Uint8Array(copy.buffer).set(lut.subarray(0, bins * 4));
  return copy;
}

/** `color` packed into a 32 bit integer that writes its bytes in order through a `Uint32Array` on this platform. */
function packColor(color: RGBA): number {
  const bytes = new Uint8ClampedArray(4);
  bytes.set(color);
  return new Uint32Array(bytes.buffer)[0];
}

/**
 * Renders the aspect of every pixel to an `outputSize` x `outputSize` RGBA image (row-major, not premultiplied).
 * When `outputSize` is larger than the gradient grid, gradients are bilinearly interpolated. Pixels whose gradient
 * is unknown are transparent.
 *
 * Output pixel `(ox, oy)` samples the gradient grid at `((ox + 0.5) * width / outputSize - 0.5,
 * (oy + 0.5) * height / outputSize - 0.5)`, where integers are pixel centers. That is always within half a pixel of
 * the tile, so interpolation only touches the 1 pixel border of the grid, which matches the neighboring tiles.
 * The gradient vector is interpolated rather than the aspect angle, so there are no artifacts where the aspect
 * wraps around north. Unknown (NaN) corners are left out of the interpolation and the remaining weights are
 * renormalized.
 *
 * A pixel is flat, and drawn with `flatColor`, when its slope is less than `minSlope` degrees at the latitude of
 * its row, or when its gradient is exactly zero. Otherwise it gets the color of the `lut` bin for its aspect.
 */
export function renderAspect(params: RenderAspectParams): Uint8ClampedArray {
  const { gradients, z, y, outputSize, lut, flatColor, minSlope } = params;
  const { width, height, gx, gy } = gradients;
  const size = outputSize;
  if (!(size >= 1) || size !== Math.floor(size)) {
    throw new Error(`outputSize must be a positive integer, got ${size}`);
  }
  const bins = lut.length >> 2;
  if (bins < 1) {
    throw new Error("lut must contain at least one color");
  }
  const cells = (width + 2) * (height + 2);
  if (!(cells > 0) || gx.length !== cells || gy.length !== cells) {
    throw new Error(
      `gradients for a ${width}x${height} tile must have ${cells} values, got ${gx.length} and ${gy.length}`,
    );
  }

  const output = new Uint8ClampedArray(size * size * 4);
  // Both views use the platform byte order, so copying 32 bit integers copies all 4 bytes of a color in order.
  const output32 = new Uint32Array(output.buffer);
  const lut32 = lutAsUint32(lut, bins);
  const flat32 = packColor(flatColor);
  const lastBin = bins - 1;
  const tanMinSlope =
    minSlope > 0
      ? minSlope >= 90
        ? Infinity
        : Math.tan(minSlope * DEG_TO_RAD)
      : 0;
  const stride = width + 2;

  if (size === width && size === height) {
    // Each output pixel is exactly at the center of a grid pixel: no interpolation needed.
    for (let oy = 0; oy < size; oy++) {
      // gradients are in meters per grid pixel, and the grid spans the tile with `width` pixels
      const threshold =
        tanMinSlope * metersPerPixel(z, y, (oy + 0.5) / size, width);
      const threshold2 = threshold * threshold;
      let g = (oy + 1) * stride + 1;
      let o = oy * size;
      for (let ox = 0; ox < size; ox++, g++, o++) {
        const dx = gx[g];
        const dy = gy[g];
        if (dx !== dx || dy !== dy) continue; // unknown: leave transparent
        const magnitude2 = dx * dx + dy * dy;
        output32[o] =
          magnitude2 < threshold2 || magnitude2 === 0
            ? flat32
            : lut32[lutBin(dx, dy, bins, lastBin)];
      }
    }
    return output;
  }

  // Horizontal sample positions are the same for every row: precompute the bordered grid column of the left
  // sample and the weights of the left and right samples.
  const columns = new Int32Array(size);
  const rightWeights = new Float64Array(size);
  const leftWeights = new Float64Array(size);
  for (let ox = 0; ox < size; ox++) {
    // multiply before dividing so that positions that land exactly on a pixel center are exact
    const sx = ((ox + 0.5) * width) / size - 0.5;
    const x0 = Math.floor(sx);
    columns[ox] = x0 + 1;
    rightWeights[ox] = sx - x0;
    leftWeights[ox] = 1 - (sx - x0);
  }

  for (let oy = 0; oy < size; oy++) {
    const threshold =
      tanMinSlope * metersPerPixel(z, y, (oy + 0.5) / size, width);
    const threshold2 = threshold * threshold;
    const sy = ((oy + 0.5) * height) / size - 0.5;
    const y0 = Math.floor(sy);
    const bottomWeight = sy - y0;
    const topWeight = 1 - bottomWeight;
    const top = (y0 + 1) * stride;
    const bottom = top + stride;
    let o = oy * size;
    for (let ox = 0; ox < size; ox++, o++) {
      const left = leftWeights[ox];
      const right = rightWeights[ox];
      const i00 = top + columns[ox];
      const i10 = bottom + columns[ox];
      let sumX = 0;
      let sumY = 0;
      let sumW = 0;
      let vx = gx[i00];
      let vy = gy[i00];
      let w = left * topWeight;
      if (vx === vx && vy === vy) {
        sumX += w * vx;
        sumY += w * vy;
        sumW += w;
      }
      vx = gx[i00 + 1];
      vy = gy[i00 + 1];
      w = right * topWeight;
      if (vx === vx && vy === vy) {
        sumX += w * vx;
        sumY += w * vy;
        sumW += w;
      }
      vx = gx[i10];
      vy = gy[i10];
      w = left * bottomWeight;
      if (vx === vx && vy === vy) {
        sumX += w * vx;
        sumY += w * vy;
        sumW += w;
      }
      vx = gx[i10 + 1];
      vy = gy[i10 + 1];
      w = right * bottomWeight;
      if (vx === vx && vy === vy) {
        sumX += w * vx;
        sumY += w * vy;
        sumW += w;
      }
      if (!(sumW > 0)) continue; // no known samples: leave transparent
      const dx = sumX / sumW;
      const dy = sumY / sumW;
      const magnitude2 = dx * dx + dy * dy;
      output32[o] =
        magnitude2 < threshold2 || magnitude2 === 0
          ? flat32
          : lut32[lutBin(dx, dy, bins, lastBin)];
    }
  }
  return output;
}
