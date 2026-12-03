import type { DemTile, Encoding } from "./types";

/**
 * Encodes elevations in meters as the RGBA pixels of a `raster-dem` image, the inverse of `decodeParsedImage`.
 *
 * Unknown (NaN) elevations are encoded as the lowest value of the encoding, `(0, 0, 0)`: -32768 meters for terrarium
 * and -10000 meters for mapbox. That is the nodata value tilesets commonly use, so where a sparse tileset has no
 * data, the tiles built from a lower zoom match the tileset's own tiles next to them instead of stepping up to 0
 * meters at the tile edge. Terrarium's -32768 meters also decodes back to unknown, while -10000 meters is a valid
 * mapbox elevation.
 *
 * - terrarium: `elevation = r * 256 + g + b / 256 - 32768`, with 1/256 meter precision
 * - mapbox: `elevation = -10000 + (r * 256 * 256 + g * 256 + b) * 0.1`, with 0.1 meter precision
 */
export function encodeDemPixels(
  tile: DemTile,
  encoding: Encoding,
): Uint8ClampedArray {
  const { data } = tile;
  const rgba = new Uint8ClampedArray(data.length * 4);
  for (let i = 0, o = 0; i < data.length; i++, o += 4) {
    const meters = data[i];
    rgba[o + 3] = 255;
    // unknown: leave r, g and b at 0, the lowest value of either encoding
    if (meters !== meters) continue;
    if (encoding === "mapbox") {
      const value = Math.min(
        0xffffff,
        Math.max(0, Math.round((meters + 10000) * 10)),
      );
      rgba[o] = (value >> 16) & 255;
      rgba[o + 1] = (value >> 8) & 255;
      rgba[o + 2] = value & 255;
    } else {
      const value = Math.min(
        65536 - 1 / 256,
        Math.max(0, Math.round((meters + 32768) * 256) / 256),
      );
      const whole = Math.floor(value);
      rgba[o] = whole >> 8;
      rgba[o + 1] = whole & 255;
      rgba[o + 2] = Math.round((value - whole) * 256);
    }
  }
  return rgba;
}
