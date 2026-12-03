import AsyncCache from "./cache";
import defaultDecodeImage from "./decode-image";
import { HeightTile } from "./height-tile";
import { computeGradients, renderAspect } from "./aspect";
import { buildColorLut } from "./color-scheme";
import { encodeAspectTile } from "./encode";
import { encodeDemPixels } from "./encode-dem";
import { encodePng } from "./png";
import { defaultGetTile } from "./protocols";
import {
  httpError,
  isAborted,
  isNotFound,
  tileUrl,
  withTimeout,
} from "./utils";
import type {
  AspectPixels,
  AspectTile,
  AspectTileFormat,
  DecodeImageFunction,
  DemManager,
  DemManagerInitizlizationParameters,
  DemTile,
  Encoding,
  FetchResponse,
  GetTileFunction,
  NormalizedAspectTileOptions,
  NormalizedColorScheme,
} from "./types";
import type { Timer } from "./performance";

/** How many color lookup tables to keep, one per color scheme in use. */
const LUT_CACHE_SIZE = 16;
/** How many DEM tile urls a sparse source remembers it got a 404 for, so it does not request them again. */
const NOT_FOUND_CACHE_SIZE = 4096;

/**
 * The fewest DEM pixels across a tile that `computeGradients` can read its 2 pixel border around from the tile's
 * neighbors.
 */
const MIN_RENDER_PIXELS = 2;

/**
 * How many zooms above a tile `dz` zooms past its `width` x `height` DEM tile to render it at, and crop it out of
 * that: the fewest that make the part of the DEM tile under the rendered tile a whole number of pixels across, at
 * integer offsets, and at least `MIN_RENDER_PIXELS`, which `computeGradients` needs. For DEM tiles whose size is not
 * a power of two, like 514 or 10 pixels, that can be more than the size alone needs. 0 renders the tile itself.
 */
function cropZoom(width: number, height: number, dz: number): number {
  for (let crop = 0; crop < dz; crop++) {
    const scale = 2 ** (dz - crop);
    const subWidth = width / scale;
    const subHeight = height / scale;
    if (
      Number.isInteger(subWidth) &&
      Number.isInteger(subHeight) &&
      subWidth >= MIN_RENDER_PIXELS &&
      subHeight >= MIN_RENDER_PIXELS
    ) {
      return crop;
    }
  }
  return dz;
}

/** A 1x1 transparent image, for tiles that have no elevation data. */
function transparentPixels(): AspectPixels {
  return { width: 1, height: 1, data: new Uint8ClampedArray(4) };
}

/**
 * Crops the pixels of tile `(cx, cy)` out of a `2^k` x `2^k` grid of tiles covering `pixels`, and scales them back
 * up to the same size with nearest-neighbor sampling.
 */
function cropTile(
  pixels: AspectPixels,
  k: number,
  cx: number,
  cy: number,
): AspectPixels {
  const { width, height } = pixels;
  const scale = 2 ** k;
  const source = new Uint32Array(
    pixels.data.buffer,
    pixels.data.byteOffset,
    width * height,
  );
  const data = new Uint8ClampedArray(width * height * 4);
  const target = new Uint32Array(data.buffer);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(
      height - 1,
      Math.floor(((cy + (y + 0.5) / height) * height) / scale),
    );
    for (let x = 0; x < width; x++) {
      const sx = Math.min(
        width - 1,
        Math.floor(((cx + (x + 0.5) / width) * width) / scale),
      );
      target[y * width + x] = source[sy * width + sx];
    }
  }
  return { width, height, data };
}

/** Catmull-Rom weights of the 4 samples around a point a fraction `t` of the way between the middle two. */
function cubicWeights(t: number, out: Float64Array, offset: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  out[offset] = (-t3 + 2 * t2 - t) / 2;
  out[offset + 1] = (3 * t3 - 5 * t2 + 2) / 2;
  out[offset + 2] = (-3 * t3 + 4 * t2 + t) / 2;
  out[offset + 3] = (t3 - t2) / 2;
}

/**
 * Resamples the elevations of tile `(cx, cy)` in a `2^k` x `2^k` grid of tiles covering `tile` to `size` x `size`
 * pixels with Catmull-Rom bicubic interpolation between pixel centers, which (unlike bilinear interpolation) keeps
 * slopes continuous so hillshading the result does not show the pixel grid of the lower zoom tile. `tile` must be
 * readable 2 pixels past its edges, like a tile combined with its neighbors, so the result lines up with its
 * neighbors. Where an elevation is unknown (NaN), falls back to bilinear interpolation of the known ones.
 */
function resampleDem(
  tile: HeightTile,
  k: number,
  cx: number,
  cy: number,
  size: number,
): DemTile {
  const scale = 2 ** k;
  const xAt = (o: number) =>
    ((cx + (o + 0.5) / size) * tile.width) / scale - 0.5;
  const yAt = (o: number) =>
    ((cy + (o + 0.5) / size) * tile.height) / scale - 0.5;
  // read each elevation the samples need once, since tile.get is a chain of closures
  const minX = Math.floor(xAt(0)) - 1;
  const minY = Math.floor(yAt(0)) - 1;
  const stride = Math.floor(xAt(size - 1)) + 3 - minX;
  const rows = Math.floor(yAt(size - 1)) + 3 - minY;
  const elevations = new Float32Array(stride * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < stride; x++) {
      elevations[y * stride + x] = tile.get(minX + x, minY + y);
    }
  }
  // horizontal sample positions and weights are the same for every row
  const columns = new Int32Array(size);
  const fractions = new Float64Array(size);
  const columnWeights = new Float64Array(size * 4);
  for (let ox = 0; ox < size; ox++) {
    const sx = xAt(ox);
    columns[ox] = Math.floor(sx) - 1 - minX;
    fractions[ox] = sx - Math.floor(sx);
    cubicWeights(fractions[ox], columnWeights, ox * 4);
  }
  const rowWeights = new Float64Array(4);
  const data = new Float32Array(size * size);
  for (let oy = 0; oy < size; oy++) {
    const sy = yAt(oy);
    const fy = sy - Math.floor(sy);
    cubicWeights(fy, rowWeights, 0);
    // index of the top left of the 4x4 samples, for the first column
    const row = (Math.floor(sy) - 1 - minY) * stride;
    for (let ox = 0; ox < size; ox++) {
      const start = row + columns[ox];
      const w = ox * 4;
      let sum = 0;
      for (let j = 0; j < 4; j++) {
        const i = start + j * stride;
        sum +=
          rowWeights[j] *
          (columnWeights[w] * elevations[i] +
            columnWeights[w + 1] * elevations[i + 1] +
            columnWeights[w + 2] * elevations[i + 2] +
            columnWeights[w + 3] * elevations[i + 3]);
      }
      if (sum === sum) {
        data[oy * size + ox] = sum;
        continue;
      }
      // some of the 16 samples are unknown: interpolate bilinearly between the known middle 4
      const fx = fractions[ox];
      const i = start + stride + 1;
      let total = 0;
      let weight = 0;
      let value = elevations[i];
      let wi = (1 - fx) * (1 - fy);
      if (value === value) {
        total += value * wi;
        weight += wi;
      }
      value = elevations[i + 1];
      wi = fx * (1 - fy);
      if (value === value) {
        total += value * wi;
        weight += wi;
      }
      value = elevations[i + stride];
      wi = (1 - fx) * fy;
      if (value === value) {
        total += value * wi;
        weight += wi;
      }
      value = elevations[i + stride + 1];
      wi = fx * fy;
      if (value === value) {
        total += value * wi;
        weight += wi;
      }
      data[oy * size + ox] = weight > 0 ? total / weight : NaN;
    }
  }
  return { width: size, height: size, data };
}

/**
 * Caches, decodes, and processes raster tiles in the current thread.
 */
export class LocalDemManager implements DemManager {
  tileCache: AsyncCache<string, FetchResponse>;
  parsedCache: AsyncCache<string, DemTile>;
  /** DEM tile urls a sparse source got a 404 for, in the order they were added */
  notFound: Set<string> = new Set();
  luts: Map<string, Uint8ClampedArray> = new Map();
  demUrlPattern: string;
  encoding: Encoding;
  maxzoom: number;
  minzoom: number;
  sparse: boolean;
  timeoutMs: number;
  loaded = Promise.resolve();
  decodeImage: DecodeImageFunction;
  getTile: GetTileFunction;

  constructor(options: DemManagerInitizlizationParameters) {
    this.tileCache = new AsyncCache(options.cacheSize);
    this.parsedCache = new AsyncCache(options.cacheSize);
    this.timeoutMs = options.timeoutMs;
    this.demUrlPattern = options.demUrlPattern;
    this.encoding = options.encoding;
    this.maxzoom = options.maxzoom;
    this.minzoom = options.minzoom ?? 0;
    this.sparse = options.sparse ?? false;
    this.decodeImage = options.decodeImage || defaultDecodeImage;
    this.getTile = options.getTile || defaultGetTile;
  }

  /** Releases the tiles and color tables this manager cached. A later request starts caching again. */
  dispose() {
    this.tileCache.clear();
    this.parsedCache.clear();
    this.notFound.clear();
    this.luts.clear();
  }

  private rememberNotFound(url: string) {
    this.notFound.add(url);
    if (this.notFound.size > NOT_FOUND_CACHE_SIZE) {
      const oldest = this.notFound.values().next().value;
      if (oldest !== undefined) this.notFound.delete(oldest);
    }
  }

  fetchTile(
    z: number,
    x: number,
    y: number,
    parentAbortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse> {
    const url = tileUrl(this.demUrlPattern, z, x, y);
    timer?.useTile(url);
    if (this.notFound.has(url)) {
      return Promise.reject(httpError(`Bad response: 404 for ${url}`, 404));
    }
    return this.tileCache.get(
      url,
      (_, childAbortController) => {
        timer?.fetchTile(url);
        const mark = timer?.marker("fetch");
        return withTimeout(
          this.timeoutMs,
          this.getTile(url, childAbortController).finally(() => mark?.()),
          childAbortController,
          `Fetching DEM tile ${url}`,
        ).catch((error) => {
          if (this.sparse && isNotFound(error)) {
            this.rememberNotFound(url);
          }
          throw error;
        });
      },
      parentAbortController,
    );
  }

  fetchAndParseTile = (
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<DemTile> => {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const url = tileUrl(this.demUrlPattern, z, x, y);

    timer?.useTile(url);

    return this.parsedCache.get(
      url,
      async (_, childAbortController) => {
        const response = await self.fetchTile(
          z,
          x,
          y,
          childAbortController,
          timer,
        );
        if (isAborted(childAbortController)) throw new Error("canceled");
        const promise = self.decodeImage(
          response.data,
          self.encoding,
          childAbortController,
        );
        const mark = timer?.marker("decode");
        const result = await promise;
        mark?.();
        return result;
      },
      abortController,
    );
  };

  /**
   * The DEM tile for the shared DEM protocol: the bytes of the tile from the source or, when a `sparse` tileset does
   * not have it, a tile built from the closest lower zoom that does, so that `raster-dem` sources using the shared
   * protocol get every tile up to `maxzoom` instead of errors and seams where the tileset has no higher zooms.
   */
  async fetchSharedDemTile(
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse> {
    try {
      return await this.fetchTile(z, x, y, abortController, timer);
    } catch (error) {
      if (!this.sparse || !isNotFound(error) || z <= this.minzoom) {
        throw error;
      }
    }
    for (
      let zoom = Math.min(z - 1, this.maxzoom);
      zoom >= this.minzoom;
      zoom--
    ) {
      if (isAborted(abortController)) throw new Error("aborted");
      const k = z - zoom;
      const ax = Math.floor(x / 2 ** k);
      const ay = Math.floor(y / 2 ** k);
      try {
        await this.fetchAndParseTile(zoom, ax, ay, abortController, timer);
      } catch (error) {
        if (isNotFound(error)) continue;
        throw error;
      }
      // the tile may arrive after this request was aborted when another request shares it: do not go on to fetch
      // its neighbors, resample and encode it for nothing
      if (isAborted(abortController)) throw new Error("aborted");
      const { neighbors } = await this.fetchNeighbors(
        zoom,
        zoom,
        ax,
        ay,
        abortController,
        timer,
      );
      if (isAborted(abortController)) throw new Error("aborted");
      const virtualTile = HeightTile.combineNeighbors(neighbors);
      if (!virtualTile) break;
      const mark = timer?.marker("render");
      const size = virtualTile.width;
      const dem = resampleDem(
        virtualTile,
        k,
        x - ax * 2 ** k,
        y - ay * 2 ** k,
        size,
      );
      const png = await encodePng(
        encodeDemPixels(dem, this.encoding),
        size,
        size,
      );
      mark?.();
      return { data: new Blob([png], { type: "image/png" }) };
    }
    throw httpError(
      `Bad response: 404 for ${tileUrl(this.demUrlPattern, z, x, y)}`,
      404,
    );
  }

  private demZoom(z: number): number {
    return Math.max(0, Math.min(z, this.maxzoom));
  }

  /**
   * The DEM under tile `z/x/y` and its 8 neighbors, at `zoom` or, when the tileset answers that the tile under it
   * does not exist, at the closest lower zoom down to `minzoom` that has it - a sparse tileset leaves out its
   * higher zooms where it has no data for them. A neighbor the tileset does not have at that zoom is filled in from
   * the closest lower zoom that has it too, interpolated to the resolution of the center tile (see
   * `fetchLowerZoomNeighbor`), and only left out when no zoom has it. Both only apply when `sparse` is enabled;
   * otherwise any failed DEM request fails the tile.
   */
  private async fetchNeighbors(
    zoom: number,
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<{ neighbors: (HeightTile | undefined)[]; zoom: number }> {
    const max = 2 ** z;
    const neighborPromises: (Promise<HeightTile | undefined> | undefined)[] =
      [];
    for (let iy = y - 1; iy <= y + 1; iy++) {
      for (let ix = x - 1; ix <= x + 1; ix++) {
        neighborPromises.push(
          iy < 0 || iy >= max
            ? undefined
            : this.fetchDemAtZoom(
                zoom,
                z,
                (ix + max) % max,
                iy,
                abortController,
                timer,
              ).catch((error) => {
                if (this.sparse && isNotFound(error)) {
                  return undefined;
                }
                throw error;
              }),
        );
      }
    }
    const neighbors = await Promise.all(neighborPromises);
    const center = neighbors[4];
    if (!this.sparse || isAborted(abortController)) {
      return { neighbors, zoom };
    }
    if (!center) {
      if (zoom <= this.minzoom) return { neighbors, zoom };
      return this.fetchNeighbors(zoom - 1, z, x, y, abortController, timer);
    }
    // At the edge of where a sparse tileset has this zoom, leaving a neighbor out would leave out half of the
    // window `computeGradients` reads at the edge of the tile, while the tile on the other side is built from a
    // lower zoom: fill it in from that lower zoom, so both sides of the edge see the same elevations.
    const fallbacks: Promise<void>[] = [];
    for (let i = 0; i < 9; i++) {
      const iy = y - 1 + Math.floor(i / 3);
      if (neighbors[i] || iy < 0 || iy >= max) continue;
      const ix = (x - 1 + (i % 3) + max) % max;
      fallbacks.push(
        this.fetchLowerZoomNeighbor(
          zoom - 1,
          z,
          ix,
          iy,
          center,
          abortController,
          timer,
        ).then((neighbor) => {
          neighbors[i] = neighbor;
        }),
      );
    }
    await Promise.all(fallbacks);
    return { neighbors, zoom };
  }

  /**
   * Tile `z/x/y`, the neighbor of `center`, which a sparse tileset does not have at the zoom of `center`, from the
   * closest zoom from `zoom` down to `minzoom` that has the DEM tile under it, or undefined when none does.
   *
   * It has the size of `center` and is bilinearly interpolated from the whole lower zoom DEM tile at the center of
   * each of its pixels, so it lines up with `center` for any zoom difference and tile size.
   */
  private async fetchLowerZoomNeighbor(
    zoom: number,
    z: number,
    x: number,
    y: number,
    center: HeightTile,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<HeightTile | undefined> {
    for (; zoom >= this.minzoom; zoom--) {
      if (isAborted(abortController)) return undefined;
      const subZ = z - zoom;
      const div = 2 ** subZ;
      let tile: DemTile;
      try {
        tile = await this.fetchAndParseTile(
          zoom,
          Math.floor(x / div),
          Math.floor(y / div),
          abortController,
          timer,
        );
      } catch (error) {
        if (isNotFound(error)) continue;
        throw error;
      }
      return HeightTile.fromRawDem(tile).resample(
        subZ,
        x % div,
        y % div,
        center.width,
        center.height,
      );
    }
    return undefined;
  }

  private async fetchDemAtZoom(
    zoom: number,
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<HeightTile> {
    const subZ = z - zoom;
    const div = 2 ** subZ;
    const newX = Math.floor(x / div);
    const newY = Math.floor(y / div);

    const tile = await this.fetchAndParseTile(
      zoom,
      newX,
      newY,
      abortController,
      timer,
    );

    return HeightTile.fromRawDem(tile).split(subZ, x % div, y % div);
  }

  private colorLut(colors: NormalizedColorScheme): Uint8ClampedArray {
    const key = JSON.stringify(colors);
    let lut = this.luts.get(key);
    if (lut) {
      // move to the end so the least recently used table is evicted first
      this.luts.delete(key);
    } else {
      lut = buildColorLut(colors);
      if (this.luts.size >= LUT_CACHE_SIZE) {
        const oldest = this.luts.keys().next().value;
        if (oldest !== undefined) this.luts.delete(oldest);
      }
    }
    this.luts.set(key, lut);
    return lut;
  }

  async fetchAspectPixels(
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<AspectPixels> {
    let { neighbors, zoom } = await this.fetchNeighbors(
      this.demZoom(z),
      z,
      x,
      y,
      abortController,
      timer,
    );
    const center = neighbors[4];
    if (!center || isAborted(abortController)) {
      return transparentPixels();
    }

    // A tile so far past the zoom of its DEM that it covers less than 2 DEM pixels, or a fraction of a pixel more
    // than a whole number of them, can not be split out of the DEM tile, so render the closest ancestor tile that
    // covers a whole number of at least 2 DEM pixels and crop it out of that.
    let renderZ = z;
    let renderX = x;
    let renderY = y;
    const scale = 2 ** (z - zoom);
    const crop = cropZoom(
      center.width * scale,
      center.height * scale,
      z - zoom,
    );
    if (crop > 0) {
      renderZ = z - crop;
      renderX = Math.floor(x / 2 ** crop);
      renderY = Math.floor(y / 2 ** crop);
      ({ neighbors, zoom } = await this.fetchNeighbors(
        zoom,
        renderZ,
        renderX,
        renderY,
        abortController,
        timer,
      ));
    }
    const virtualTile = HeightTile.combineNeighbors(neighbors);
    if (!virtualTile || isAborted(abortController)) {
      return transparentPixels();
    }

    const mark = timer?.marker("render");
    const outputSize = Math.round(virtualTile.width * 2 ** (renderZ - zoom));
    const data = renderAspect({
      gradients: computeGradients(virtualTile),
      z: renderZ,
      y: renderY,
      outputSize,
      lut: this.colorLut(options.colors),
      flatColor: options.flatColor,
      minSlope: options.minSlope,
    });
    let pixels: AspectPixels = { width: outputSize, height: outputSize, data };
    if (crop > 0) {
      pixels = cropTile(
        pixels,
        crop,
        x - renderX * 2 ** crop,
        y - renderY * 2 ** crop,
      );
    }
    mark?.();
    return pixels;
  }

  async fetchAspectTile(
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    format: AspectTileFormat,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<AspectTile> {
    const pixels = await this.fetchAspectPixels(
      z,
      x,
      y,
      options,
      abortController,
      timer,
    );
    const mark = timer?.marker("render");
    const tile = await encodeAspectTile(pixels, format);
    mark?.();
    return tile;
  }
}
