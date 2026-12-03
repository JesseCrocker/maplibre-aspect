import { crc32, inflateSync } from "node:zlib";
import { PNG } from "pngjs";
import { encodePng } from "./png";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

interface Chunk {
  type: string;
  data: Uint8Array;
}

/** Splits a PNG into chunks, checking the signature, chunk lengths and CRCs with an independent implementation. */
function readChunks(png: ArrayBuffer): Chunk[] {
  const bytes = new Uint8Array(png);
  const view = new DataView(png);
  expect([...bytes.subarray(0, 8)]).toEqual(SIGNATURE);
  const chunks: Chunk[] = [];
  let offset = 8;
  while (offset < bytes.length) {
    expect(offset + 12).toBeLessThanOrEqual(bytes.length);
    const length = view.getUint32(offset);
    const end = offset + 8 + length;
    expect(end + 4).toBeLessThanOrEqual(bytes.length);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    expect(view.getUint32(end)).toBe(crc32(bytes.subarray(offset + 4, end)));
    chunks.push({ type, data: bytes.subarray(offset + 8, end) });
    offset = end + 4;
  }
  expect(offset).toBe(bytes.length);
  return chunks;
}

/** Concatenates the IDAT chunks of a PNG into the zlib stream they hold. */
function zlibStream(chunks: Chunk[]): Uint8Array {
  return Buffer.concat(
    chunks.filter((c) => c.type === "IDAT").map((c) => c.data),
  );
}

/** Decodes a PNG with pngjs, which also verifies its CRCs. */
function decode(png: ArrayBuffer): PNG {
  return PNG.sync.read(Buffer.from(png), { checkCRC: true });
}

/** Checks the structure of an encoded PNG and that it decodes to exactly the original pixels. */
function expectRoundTrip(
  png: ArrayBuffer,
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Chunk[] {
  expect(png).toBeInstanceOf(ArrayBuffer);
  const chunks = readChunks(png);
  expect(chunks[0].type).toBe("IHDR");
  expect(chunks[0].data.length).toBe(13);
  const ihdr = new DataView(
    chunks[0].data.buffer,
    chunks[0].data.byteOffset,
    13,
  );
  expect(ihdr.getUint32(0)).toBe(width);
  expect(ihdr.getUint32(4)).toBe(height);
  expect([...chunks[0].data.subarray(8)]).toEqual([8, 6, 0, 0, 0]);
  const types = chunks.map((c) => c.type);
  expect(types[types.length - 1]).toBe("IEND");
  expect(chunks[chunks.length - 1].data.length).toBe(0);
  expect(types.slice(1, -1).every((t) => t === "IDAT")).toBe(true);
  expect(types.length).toBeGreaterThanOrEqual(3);

  // the scanlines are each a valid filter type byte and a row of pixels
  const scanlines = inflateSync(zlibStream(chunks));
  expect(scanlines.length).toBe(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    expect([0, 1]).toContain(scanlines[y * (width * 4 + 1)]);
  }

  const decoded = decode(png);
  expect(decoded.width).toBe(width);
  expect(decoded.height).toBe(height);
  expect(Buffer.from(decoded.data).equals(Buffer.from(data))).toBe(true);
  return chunks;
}

/** Deterministic pseudo-random bytes, so failures are reproducible. */
function randomPixels(width: number, height: number, seed = 1): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let state = seed;
  for (let i = 0; i < data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    data[i] = state >>> 24;
  }
  return data;
}

function flatPixels(
  width: number,
  height: number,
  [r, g, b, a]: number[],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

const originalCompressionStream = globalThis.CompressionStream;

function setCompressionStream(value: unknown): void {
  Object.defineProperty(globalThis, "CompressionStream", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => setCompressionStream(originalCompressionStream));

/** Removes `CompressionStream` until the test ends, so `encodePng` stores the image data uncompressed. */
function withoutCompressionStream(): void {
  delete (globalThis as { CompressionStream?: unknown }).CompressionStream;
  expect(typeof CompressionStream).toBe("undefined");
}

/** Checks that a zlib stream consists only of valid stored (uncompressed) deflate blocks, and counts them. */
function countStoredBlocks(zlib: Uint8Array): number {
  expect(zlib[0]).toBe(0x78);
  expect((zlib[0] * 256 + zlib[1]) % 31).toBe(0);
  let offset = 2;
  let blocks = 0;
  for (;;) {
    const header = zlib[offset];
    expect(header & 0b110).toBe(0); // BTYPE 00: stored
    const len = zlib[offset + 1] | (zlib[offset + 2] << 8);
    const nlen = zlib[offset + 3] | (zlib[offset + 4] << 8);
    expect(nlen).toBe(~len & 0xffff);
    expect(len).toBeLessThanOrEqual(65535);
    offset += 5 + len;
    blocks++;
    if (header & 1) {
      break;
    }
  }
  expect(offset + 4).toBe(zlib.length);
  return blocks;
}

const sizes: [number, number][] = [
  [1, 1],
  [3, 7],
  [17, 5],
  [1, 9],
  [9, 1],
  [256, 256],
];

describe.each([
  ["CompressionStream", () => {}],
  ["stored fallback", withoutCompressionStream],
])("encodePng with %s", (_name, setup) => {
  beforeEach(setup);

  test.each(sizes)("round trips random %ix%i pixels", async (width, height) => {
    const data = randomPixels(width, height, width * 31 + height);
    expectRoundTrip(await encodePng(data, width, height), data, width, height);
  });

  test("round trips arbitrary alpha values exactly", async () => {
    // every alpha value with colors that would change if anything premultiplied them
    const data = new Uint8ClampedArray(256 * 4);
    for (let a = 0; a < 256; a++) {
      data.set([255 - a, a, (a * 7) & 0xff, a], a * 4);
    }
    expectRoundTrip(await encodePng(data, 16, 16), data, 16, 16);
  });

  test("round trips fully transparent pixels with color", async () => {
    const data = flatPixels(5, 3, [12, 200, 77, 0]);
    expectRoundTrip(await encodePng(data, 5, 3), data, 5, 3);
  });

  test("round trips an image larger than one stored block", async () => {
    // 200 * (300 * 4 + 1) = 240200 bytes of scanlines, 4 stored blocks
    const data = randomPixels(300, 200, 7);
    expectRoundTrip(await encodePng(data, 300, 200), data, 300, 200);
  });

  test("round trips smooth gradients across rows", async () => {
    const width = 64;
    const height = 48;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        data.set([x * 4, y * 5, (x + y) & 0xff, 255 - x], (y * width + x) * 4);
      }
    }
    expectRoundTrip(await encodePng(data, width, height), data, width, height);
  });

  test("accepts views into a larger buffer", async () => {
    const backing = randomPixels(10, 10, 3);
    const data = new Uint8ClampedArray(backing.buffer, 4 * 5, 4 * 6 * 3);
    expectRoundTrip(await encodePng(data, 6, 3), data, 6, 3);
  });

  test("returns a buffer with exactly the PNG bytes", async () => {
    const png = await encodePng(randomPixels(4, 4), 4, 4);
    const chunks = readChunks(png);
    expect(png.byteLength).toBe(
      8 + chunks.reduce((sum, c) => sum + 12 + c.data.length, 0),
    );
  });

  test("does not modify the input", async () => {
    const data = randomPixels(20, 10, 5);
    const copy = data.slice();
    await encodePng(data, 20, 10);
    expect(data).toEqual(copy);
  });

  test("writes valid CRCs for chunks of every length modulo 8", async () => {
    // a 1 x h image has 5h bytes of scanlines, so the stored IDAT chunks (type + data = 15 + 5h bytes) of
    // h = 1...8 end at every offset within the 8 bytes the CRC processes at a time
    for (let height = 1; height <= 8; height++) {
      const data = randomPixels(1, height, height + 40);
      expectRoundTrip(await encodePng(data, 1, height), data, 1, height);
    }
  });

  test("encodes several images concurrently", async () => {
    const images = sizes.map(([width, height], i) => ({
      width,
      height,
      data: randomPixels(width, height, 100 + i),
    }));
    const pngs = await Promise.all(
      images.map(({ width, height, data }) => encodePng(data, width, height)),
    );
    pngs.forEach((png, i) => {
      const { width, height, data } = images[i];
      expectRoundTrip(png, data, width, height);
    });
  });
});

describe("compression", () => {
  test("uses CompressionStream when available", async () => {
    const formats: CompressionFormat[] = [];
    setCompressionStream(
      class extends originalCompressionStream {
        constructor(format: CompressionFormat) {
          formats.push(format);
          super(format);
        }
      },
    );
    const width = 300;
    const height = 200;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i++) {
      data[i] = (i >> 6) & 0xff;
    }
    const chunks = expectRoundTrip(
      await encodePng(data, width, height),
      data,
      width,
      height,
    );
    expect(formats).toEqual(["deflate"]);
    const zlib = zlibStream(chunks);
    expect(zlib[0] & 0x0f).toBe(8); // deflate
    expect((zlib[0] * 256 + zlib[1]) % 31).toBe(0);
    expect(zlib[2] & 0b110).not.toBe(0); // the first block is compressed, not stored
    expect(zlib.length).toBeLessThan(data.length / 10);
  });

  test("stored fallback writes valid stored blocks of at most 65535 bytes", async () => {
    withoutCompressionStream();
    const width = 300;
    const height = 200;
    const data = randomPixels(width, height, 11);
    const chunks = expectRoundTrip(
      await encodePng(data, width, height),
      data,
      width,
      height,
    );
    const zlib = zlibStream(chunks);
    const rawLength = height * (width * 4 + 1);
    expect(countStoredBlocks(zlib)).toBe(Math.ceil(rawLength / 65535));
    expect(zlib.length).toBe(2 + rawLength + 5 * 4 + 4);
  });

  test("stored fallback writes the exact bytes of a 1x1 image", async () => {
    withoutCompressionStream();
    const png = await encodePng(new Uint8Array([0x12, 0x34, 0x56, 0x78]), 1, 1);
    // built by hand: the IHDR and IEND CRCs are the well-known values for a 1x1 8-bit RGBA image, the Adler-32
    // of the scanline [1, 0x12, 0x34, 0x56, 0x78] is a = 278 = 0x116, b = 530 = 0x212
    const expected = [
      "89504e470d0a1a0a", // signature
      "0000000d", // IHDR: length 13
      "49484452", // "IHDR"
      "00000001", // width 1
      "00000001", // height 1
      "08", // bit depth 8
      "06", // color type 6: RGBA
      "000000", // compression, filter and interlace methods 0
      "1f15c489", // CRC
      "00000010", // IDAT: length 16
      "49444154", // "IDAT"
      "7801", // zlib header
      "01", // BFINAL, BTYPE 00 (stored)
      "0500faff", // LEN 5, NLEN ~5, little-endian
      "01", // filter type 1 (Sub)
      "12345678", // the first pixel of a row is stored as is
      "02120116", // Adler-32
      "2b6cbf70", // CRC
      "00000000", // IEND: length 0
      "49454e44", // "IEND"
      "ae426082", // CRC
    ].join("");
    expect(Buffer.from(png).toString("hex")).toBe(expected);
  });

  test("stored fallback writes one final block for small images", async () => {
    withoutCompressionStream();
    const chunks = readChunks(await encodePng(randomPixels(2, 2), 2, 2));
    expect(countStoredBlocks(zlibStream(chunks))).toBe(1);
  });

  test("stored fallback handles scanlines that exactly fill blocks", async () => {
    withoutCompressionStream();
    // 15 * (1092 * 4 + 1) = 65535 * 1 exactly fills one block; 30 rows fill exactly two
    for (const height of [15, 30]) {
      const data = randomPixels(1092, height, height);
      const chunks = expectRoundTrip(
        await encodePng(data, 1092, height),
        data,
        1092,
        height,
      );
      expect(countStoredBlocks(zlibStream(chunks))).toBe(height / 15);
    }
  });

  test("compresses a flat color image much smaller than the stored fallback", async () => {
    const data = flatPixels(512, 512, [230, 120, 20, 180]);
    const compressed = await encodePng(data, 512, 512);
    withoutCompressionStream();
    const stored = await encodePng(data, 512, 512);
    expectRoundTrip(compressed, data, 512, 512);
    expectRoundTrip(stored, data, 512, 512);
    expect(stored.byteLength).toBeGreaterThan(512 * 512 * 4);
    expect(compressed.byteLength).toBeLessThan(stored.byteLength / 100);
  });

  test("falls back to stored when the CompressionStream constructor throws", async () => {
    setCompressionStream(
      class {
        constructor() {
          throw new TypeError("unsupported format");
        }
      },
    );
    const data = randomPixels(40, 30, 13);
    const chunks = expectRoundTrip(await encodePng(data, 40, 30), data, 40, 30);
    expect(countStoredBlocks(zlibStream(chunks))).toBe(1);
  });

  test("falls back to stored when the CompressionStream errors", async () => {
    setCompressionStream(
      class {
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<Uint8Array>;
        constructor() {
          const transform = new TransformStream<Uint8Array, Uint8Array>({
            transform() {
              throw new Error("compression failed");
            },
          });
          this.readable = transform.readable;
          this.writable = transform.writable;
        }
      },
    );
    const data = randomPixels(40, 30, 17);
    const chunks = expectRoundTrip(await encodePng(data, 40, 30), data, 40, 30);
    expect(countStoredBlocks(zlibStream(chunks))).toBe(1);
  });

  test("combines a CompressionStream's output chunks", async () => {
    const Original = originalCompressionStream;
    // re-chunk real deflate output into many small pieces
    setCompressionStream(
      class {
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<BufferSource>;
        constructor(format: CompressionFormat) {
          const inner = new Original(format);
          this.writable = inner.writable;
          this.readable = inner.readable.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                for (let i = 0; i < chunk.length; i += 7) {
                  controller.enqueue(chunk.slice(i, i + 7));
                }
              },
            }),
          );
        }
      },
    );
    const data = randomPixels(64, 64, 19);
    expectRoundTrip(await encodePng(data, 64, 64), data, 64, 64);
  });
});

describe("validation", () => {
  test.each([
    [0, 1],
    [1, 0],
    [-1, 1],
    [1.5, 2],
    [2, Number.NaN],
    [Number.POSITIVE_INFINITY, 1],
    [2 ** 31, 1],
  ])("rejects invalid dimensions %p x %p", async (width, height) => {
    await expect(encodePng(new Uint8Array(4), width, height)).rejects.toThrow(
      /must be an integer from 1 to 2147483647/,
    );
  });

  test.each([0, 4 * 6 - 1, 4 * 6 + 1, 4 * 6 * 2])(
    "rejects %i bytes of data for a 3x2 image",
    async (length) => {
      await expect(encodePng(new Uint8Array(length), 3, 2)).rejects.toThrow(
        /must be width \* height \* 4 = 24 bytes/,
      );
    },
  );
});
