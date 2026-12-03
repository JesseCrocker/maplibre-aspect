import { encodePng } from "./png";
import type { AspectPixels, AspectTile, AspectTileFormat } from "./types";

/**
 * Encodes rendered aspect pixels in the requested format: an `ImageBitmap` for `"bitmap"` when
 * `createImageBitmap` and `ImageData` are available (otherwise falls back to PNG), or PNG bytes for `"png"`.
 *
 * The bitmap is created with default `createImageBitmap` options, so its colors are premultiplied by alpha the same
 * way maplibre decodes PNG raster tiles by default, and both formats render identically with maplibre's default
 * raster handling. They differ with maplibre-gl v6's `RasterTileSource.setPremultiplyAlpha(false)`: maplibre then
 * decodes PNG bytes without premultiplying, but uses an `ImageBitmap` from a protocol handler as it is, and WebGL
 * ignores `UNPACK_PREMULTIPLY_ALPHA` for `ImageBitmap`s, so the setting has no effect on bitmaps. maplibre does not
 * pass the setting to protocol handlers, so this cannot adapt to it. Creating the bitmap with
 * `premultiplyAlpha: "none"` would not help either, it would break the default case instead.
 */
export async function encodeAspectTile(
  pixels: AspectPixels,
  format: AspectTileFormat,
): Promise<AspectTile> {
  const { width, height, data } = pixels;
  if (format === "bitmap") {
    const bitmap = await createBitmap(pixels);
    if (bitmap) {
      return { width, height, data: bitmap };
    }
  }
  return { width, height, data: await encodePng(data, width, height) };
}

/**
 * Creates an `ImageBitmap` of the pixels, or returns `undefined` if this environment cannot (no
 * `createImageBitmap` or `ImageData`, or either one fails).
 */
async function createBitmap({
  width,
  height,
  data,
}: AspectPixels): Promise<ImageBitmap | undefined> {
  if (
    typeof createImageBitmap !== "function" ||
    typeof ImageData !== "function"
  ) {
    return undefined;
  }
  try {
    // `ImageData` is typed to take an array backed by an `ArrayBuffer`, while `AspectPixels.data` may be backed by
    // any `ArrayBufferLike`. Rendered pixels are always `ArrayBuffer`-backed, and if not, the constructor throws and
    // this falls back to PNG.
    const imageData = new ImageData(
      data as Uint8ClampedArray<ArrayBuffer>,
      width,
      height,
    );
    return await createImageBitmap(imageData);
  } catch (_error) {
    return undefined;
  }
}
