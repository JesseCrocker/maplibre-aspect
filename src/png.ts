/** The 8 bytes every PNG file starts with. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Chunk types as big-endian 32-bit integers. */
const IHDR = 0x49484452;
const IDAT = 0x49444154;
const IEND = 0x49454e44;
/** Bytes a chunk adds around its data: length (4), type (4) and CRC (4). */
const CHUNK_OVERHEAD = 12;
const IHDR_LENGTH = 13;
/** Largest chunk length (and image width and height) the PNG spec allows. */
const MAX_PNG_INT = 0x7fffffff;
/** PNG filter type 1: each byte is stored as the difference from the same channel of the pixel to its left. */
const FILTER_SUB = 1;
/** Bytes per pixel of 8-bit RGBA. */
const BYTES_PER_PIXEL = 4;
/** Largest number of bytes a stored (uncompressed) deflate block can hold. */
const MAX_STORED_BLOCK = 0xffff;
/** Bytes a stored deflate block adds: the block header byte, LEN (2) and NLEN (2). */
const STORED_BLOCK_OVERHEAD = 5;
/** Bytes a zlib stream adds: the 2-byte header and the 4-byte Adler-32 trailer. */
const ZLIB_OVERHEAD = 6;
const ADLER_MOD = 65521;
/**
 * Most bytes Adler-32 can sum before its sums must be reduced modulo 65521 to stay exact 32-bit values (zlib's
 * NMAX): the largest n with 255 * n * (n + 1) / 2 + (n + 1) * 65520 < 2^32.
 */
const ADLER_CHUNK = 5552;

/** Writes the zlib-compressed image data to `out` starting at `offset`. */
type ZlibWriter = (out: Uint8Array, offset: number) => void;

/**
 * Encodes RGBA pixels (row-major, not premultiplied) as an 8-bit RGBA PNG image. Uses `CompressionStream`
 * to deflate the image data when it is available, otherwise stores it uncompressed.
 *
 * @param data `width * height * 4` bytes of red, green, blue and alpha for each pixel, row by row from the top.
 * @param width Image width in pixels, a positive integer.
 * @param height Image height in pixels, a positive integer.
 * @returns A buffer containing exactly the bytes of the PNG file.
 * @throws If the dimensions are not positive integers within the PNG limit, or `data` is not `width * height * 4`
 * bytes long.
 */
export async function encodePng(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Promise<ArrayBuffer> {
  validateDimension("width", width);
  validateDimension("height", height);
  const expectedLength = width * height * BYTES_PER_PIXEL;
  if (data.length !== expectedLength) {
    throw new Error(
      `PNG data must be width * height * 4 = ${expectedLength} bytes for a ${width}x${height} image, got ${data.length}`,
    );
  }

  const scanlines = filterScanlines(data, width, height);
  const compressed = await deflate(scanlines);
  if (compressed) {
    let length = 0;
    for (const chunk of compressed) {
      length += chunk.length;
    }
    return writePng(width, height, length, (out, offset) => {
      for (const chunk of compressed) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
    });
  }
  return writePng(
    width,
    height,
    storedZlibLength(scanlines.length),
    (out, offset) => writeStoredZlib(scanlines, out, offset),
  );
}

function validateDimension(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_PNG_INT) {
    throw new Error(
      `PNG ${name} must be an integer from 1 to ${MAX_PNG_INT}, got ${value}`,
    );
  }
}

/** Lays out the image data as PNG scanlines: each row is a filter type byte followed by the Sub-filtered row. */
function filterScanlines(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  const rowBytes = width * BYTES_PER_PIXEL;
  const scanlines = new Uint8Array(height * (rowBytes + 1));
  let src = 0;
  let dst = 0;
  for (let y = 0; y < height; y++) {
    scanlines[dst++] = FILTER_SUB;
    // the first pixel has no left neighbor, so it is stored as is
    scanlines[dst] = data[src];
    scanlines[dst + 1] = data[src + 1];
    scanlines[dst + 2] = data[src + 2];
    scanlines[dst + 3] = data[src + 3];
    const rowEnd = src + rowBytes;
    // assigning to a Uint8Array wraps negative differences modulo 256, as the Sub filter requires
    for (
      let i = src + BYTES_PER_PIXEL, o = dst + BYTES_PER_PIXEL;
      i < rowEnd;
      i++, o++
    ) {
      scanlines[o] = data[i] - data[i - BYTES_PER_PIXEL];
    }
    src = rowEnd;
    dst += rowBytes;
  }
  return scanlines;
}

/**
 * Compresses `data` into a zlib (RFC 1950) stream with `CompressionStream`, returning the chunks of the stream, or
 * `undefined` if `CompressionStream` is unavailable or fails.
 */
async function deflate(
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array[] | undefined> {
  if (typeof CompressionStream !== "function") {
    return undefined;
  }
  try {
    // the "deflate" format is a zlib stream, which is what PNG IDAT chunks contain
    const stream = new CompressionStream("deflate");
    const writer = stream.writable.getWriter();
    // Read while writing: awaiting the write first could stall once the readable side applies backpressure.
    // Any failure also errors the readable side, so it is reported by `read()` below.
    writer.write(data).catch(ignore);
    writer.close().catch(ignore);
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return chunks;
      }
      chunks.push(value);
    }
  } catch (_error) {
    return undefined;
  }
}

function ignore(): void {}

/** Length of the zlib stream `writeStoredZlib` writes for `length` bytes of data. */
function storedZlibLength(length: number): number {
  const blocks = Math.max(1, Math.ceil(length / MAX_STORED_BLOCK));
  return ZLIB_OVERHEAD + length + blocks * STORED_BLOCK_OVERHEAD;
}

/** Writes `data` to `out` at `offset` as a zlib stream of uncompressed (stored) deflate blocks. */
function writeStoredZlib(
  data: Uint8Array,
  out: Uint8Array,
  offset: number,
): void {
  // CMF: deflate with a 32K window; FLG: no preset dictionary, fastest compression level, check bits so that
  // (CMF * 256 + FLG) is a multiple of 31
  out[offset++] = 0x78;
  out[offset++] = 0x01;
  const length = data.length;
  let pos = 0;
  do {
    const blockLength = Math.min(MAX_STORED_BLOCK, length - pos);
    const end = pos + blockLength;
    // BFINAL on the last block, BTYPE 00 (stored); the rest of the byte is padding to the byte boundary
    out[offset] = end === length ? 1 : 0;
    // LEN and its ones' complement NLEN, little-endian
    out[offset + 1] = blockLength & 0xff;
    out[offset + 2] = blockLength >>> 8;
    out[offset + 3] = ~blockLength & 0xff;
    out[offset + 4] = (~blockLength >>> 8) & 0xff;
    out.set(data.subarray(pos, end), offset + STORED_BLOCK_OVERHEAD);
    offset += STORED_BLOCK_OVERHEAD + blockLength;
    pos = end;
  } while (pos < length);
  const checksum = adler32(data);
  out[offset] = checksum >>> 24;
  out[offset + 1] = (checksum >>> 16) & 0xff;
  out[offset + 2] = (checksum >>> 8) & 0xff;
  out[offset + 3] = checksum & 0xff;
}

/** Computes the Adler-32 checksum of `data`, deferring the modulo until the sums could overflow. */
function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  const length = data.length;
  let i = 0;
  while (i < length) {
    const end = Math.min(i + ADLER_CHUNK, length);
    for (; i < end; i++) {
      a += data[i];
      b += a;
    }
    a %= ADLER_MOD;
    b %= ADLER_MOD;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * Writes a complete PNG file: the signature, an IHDR chunk for an 8-bit RGBA image, one IDAT chunk with the
 * `zlibLength`-byte zlib stream that `writeZlib` writes, and an IEND chunk.
 */
function writePng(
  width: number,
  height: number,
  zlibLength: number,
  writeZlib: ZlibWriter,
): ArrayBuffer {
  if (zlibLength > MAX_PNG_INT) {
    throw new Error(
      `PNG image data is too large: ${zlibLength} bytes after compression, but a chunk can hold at most ${MAX_PNG_INT}`,
    );
  }
  const buffer = new ArrayBuffer(
    PNG_SIGNATURE.length +
      CHUNK_OVERHEAD +
      IHDR_LENGTH +
      CHUNK_OVERHEAD +
      zlibLength +
      CHUNK_OVERHEAD,
  );
  const png = new Uint8Array(buffer);
  const view = new DataView(buffer);
  png.set(PNG_SIGNATURE);
  let offset = PNG_SIGNATURE.length;

  let dataOffset = beginChunk(view, offset, IHDR, IHDR_LENGTH);
  view.setUint32(dataOffset, width);
  view.setUint32(dataOffset + 4, height);
  png[dataOffset + 8] = 8; // bit depth
  png[dataOffset + 9] = 6; // color type: RGBA
  png[dataOffset + 10] = 0; // compression method: deflate
  png[dataOffset + 11] = 0; // filter method: adaptive, with a filter type byte per scanline
  png[dataOffset + 12] = 0; // interlace method: none
  offset = endChunk(png, view, offset, IHDR_LENGTH);

  dataOffset = beginChunk(view, offset, IDAT, zlibLength);
  writeZlib(png, dataOffset);
  offset = endChunk(png, view, offset, zlibLength);

  beginChunk(view, offset, IEND, 0);
  endChunk(png, view, offset, 0);
  return buffer;
}

/** Writes the length and type of a chunk that starts at `offset`, and returns the offset of its data. */
function beginChunk(
  view: DataView,
  offset: number,
  type: number,
  length: number,
): number {
  view.setUint32(offset, length);
  view.setUint32(offset + 4, type);
  return offset + 8;
}

/**
 * Writes the CRC of the chunk that starts at `offset` and has `length` bytes of data, and returns the offset
 * just past the chunk.
 */
function endChunk(
  png: Uint8Array,
  view: DataView,
  offset: number,
  length: number,
): number {
  const crcOffset = offset + 8 + length;
  // the CRC covers the chunk type and data, but not the length
  view.setUint32(crcOffset, crc32(png, offset + 4, crcOffset));
  return crcOffset + 4;
}

/**
 * CRC-32 lookup tables for slicing-by-8, built on first use: 8 consecutive tables of 256 entries, where table `k`
 * holds the CRC of each byte value followed by `k` zero bytes. Stored as signed integers so the checksum math stays
 * in 32-bit integers.
 */
let crcTables: Int32Array | undefined;

function getCrcTables(): Int32Array {
  if (!crcTables) {
    const tables = new Int32Array(256 * 8);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      tables[n] = c;
    }
    for (let n = 0; n < 256; n++) {
      let c = tables[n];
      for (let k = 256; k < tables.length; k += 256) {
        c = tables[c & 0xff] ^ (c >>> 8);
        tables[k + n] = c;
      }
    }
    crcTables = tables;
  }
  return crcTables;
}

/** Computes the CRC-32 (as used by PNG and zlib) of `data[start...end)`, 8 bytes at a time. */
function crc32(data: Uint8Array, start: number, end: number): number {
  const t = getCrcTables();
  let crc = -1;
  let i = start;
  for (const end8 = end - 7; i < end8; i += 8) {
    const lo =
      crc ^
      (data[i] |
        (data[i + 1] << 8) |
        (data[i + 2] << 16) |
        (data[i + 3] << 24));
    const hi =
      data[i + 4] |
      (data[i + 5] << 8) |
      (data[i + 6] << 16) |
      (data[i + 7] << 24);
    crc =
      t[1792 + (lo & 0xff)] ^
      t[1536 + ((lo >>> 8) & 0xff)] ^
      t[1280 + ((lo >>> 16) & 0xff)] ^
      t[1024 + (lo >>> 24)] ^
      t[768 + (hi & 0xff)] ^
      t[512 + ((hi >>> 8) & 0xff)] ^
      t[256 + ((hi >>> 16) & 0xff)] ^
      t[hi >>> 24];
  }
  for (; i < end; i++) {
    crc = t[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}
