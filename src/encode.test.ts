import { PNG } from "pngjs";
import { encodeAspectTile } from "./encode";
import type { AspectPixels } from "./types";

function pixels(width: number, height: number): AspectPixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    data[i] = (i * 37) & 0xff;
  }
  return { width, height, data };
}

function expectPng(result: ArrayBuffer | ImageBitmap, input: AspectPixels) {
  expect(result).toBeInstanceOf(ArrayBuffer);
  const png = PNG.sync.read(Buffer.from(result as ArrayBuffer));
  expect(png.width).toBe(input.width);
  expect(png.height).toBe(input.height);
  expect(Buffer.from(png.data).equals(Buffer.from(input.data))).toBe(true);
}

class FakeImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    if (data.length !== width * height * 4) {
      throw new RangeError("bad size");
    }
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

const fakeBitmap = { width: 3, height: 2, close() {} };

const globals = globalThis as {
  createImageBitmap?: unknown;
  ImageData?: unknown;
};
const original = {
  createImageBitmap: globals.createImageBitmap,
  ImageData: globals.ImageData,
};

function setGlobal(name: keyof typeof original, value: unknown) {
  if (value === undefined) {
    delete globals[name];
  } else {
    globals[name] = value;
  }
}

afterEach(() => {
  setGlobal("createImageBitmap", original.createImageBitmap);
  setGlobal("ImageData", original.ImageData);
});

test("node has no createImageBitmap or ImageData", () => {
  expect(typeof createImageBitmap).toBe("undefined");
  expect(typeof ImageData).toBe("undefined");
});

test("png", async () => {
  const input = pixels(3, 2);
  const result = await encodeAspectTile(input, "png");
  expect(result.width).toBe(3);
  expect(result.height).toBe(2);
  expectPng(result.data, input);
});

test("png ignores createImageBitmap", async () => {
  const create = jest.fn().mockResolvedValue(fakeBitmap);
  setGlobal("createImageBitmap", create);
  setGlobal("ImageData", FakeImageData);
  const input = pixels(3, 2);
  const result = await encodeAspectTile(input, "png");
  expectPng(result.data, input);
  expect(create).not.toHaveBeenCalled();
});

test("bitmap falls back to png without createImageBitmap or ImageData", async () => {
  const input = pixels(5, 4);
  const result = await encodeAspectTile(input, "bitmap");
  expect(result.width).toBe(5);
  expect(result.height).toBe(4);
  expectPng(result.data, input);
});

test("bitmap falls back to png without ImageData", async () => {
  const create = jest.fn().mockResolvedValue(fakeBitmap);
  setGlobal("createImageBitmap", create);
  const input = pixels(3, 2);
  const result = await encodeAspectTile(input, "bitmap");
  expectPng(result.data, input);
  expect(create).not.toHaveBeenCalled();
});

test("bitmap falls back to png without createImageBitmap", async () => {
  setGlobal("ImageData", FakeImageData);
  const input = pixels(3, 2);
  expectPng((await encodeAspectTile(input, "bitmap")).data, input);
});

test("bitmap uses createImageBitmap with default options", async () => {
  const create = jest.fn().mockResolvedValue(fakeBitmap);
  setGlobal("createImageBitmap", create);
  setGlobal("ImageData", FakeImageData);
  const input = pixels(3, 2);
  const result = await encodeAspectTile(input, "bitmap");
  expect(result).toEqual({ width: 3, height: 2, data: fakeBitmap });
  expect(result.data).toBe(fakeBitmap);
  expect(create).toHaveBeenCalledTimes(1);
  const args = create.mock.calls[0];
  // only the image: no premultiplyAlpha, colorSpaceConversion or other options
  expect(args).toHaveLength(1);
  const imageData = args[0] as FakeImageData;
  expect(imageData).toBeInstanceOf(FakeImageData);
  expect(imageData.width).toBe(3);
  expect(imageData.height).toBe(2);
  // wraps the rendered pixels without copying them
  expect(imageData.data).toBe(input.data);
});

test("bitmap falls back to png when createImageBitmap rejects", async () => {
  const create = jest.fn().mockRejectedValue(new Error("decode failed"));
  setGlobal("createImageBitmap", create);
  setGlobal("ImageData", FakeImageData);
  const input = pixels(4, 3);
  const result = await encodeAspectTile(input, "bitmap");
  expect(create).toHaveBeenCalledTimes(1);
  expect(result.width).toBe(4);
  expect(result.height).toBe(3);
  expectPng(result.data, input);
});

test("bitmap falls back to png when createImageBitmap throws", async () => {
  const create = jest.fn(() => {
    throw new Error("not allowed");
  });
  setGlobal("createImageBitmap", create);
  setGlobal("ImageData", FakeImageData);
  const input = pixels(4, 3);
  expectPng((await encodeAspectTile(input, "bitmap")).data, input);
  expect(create).toHaveBeenCalledTimes(1);
});

test("bitmap falls back to png when the ImageData constructor throws", async () => {
  const create = jest.fn().mockResolvedValue(fakeBitmap);
  setGlobal("createImageBitmap", create);
  setGlobal(
    "ImageData",
    class {
      constructor() {
        throw new TypeError("shared buffers are not allowed");
      }
    },
  );
  const input = pixels(2, 7);
  const result = await encodeAspectTile(input, "bitmap");
  expect(create).not.toHaveBeenCalled();
  expect(result.width).toBe(2);
  expect(result.height).toBe(7);
  expectPng(result.data, input);
});

test.each(["png", "bitmap"] as const)(
  "%s rejects pixel data that does not match the size",
  async (format) => {
    const input = { width: 3, height: 2, data: new Uint8ClampedArray(20) };
    await expect(encodeAspectTile(input, format)).rejects.toThrow(
      /must be width \* height \* 4 = 24 bytes/,
    );
  },
);

test("bitmap rejects mismatched pixel data after ImageData refuses it", async () => {
  const create = jest.fn().mockResolvedValue(fakeBitmap);
  setGlobal("createImageBitmap", create);
  setGlobal("ImageData", FakeImageData);
  const input = { width: 3, height: 2, data: new Uint8ClampedArray(28) };
  await expect(encodeAspectTile(input, "bitmap")).rejects.toThrow(
    /must be width \* height \* 4 = 24 bytes/,
  );
  expect(create).not.toHaveBeenCalled();
});

test("bitmap wraps a view into a larger buffer as is", async () => {
  const create = jest.fn().mockResolvedValue(fakeBitmap);
  setGlobal("createImageBitmap", create);
  setGlobal("ImageData", FakeImageData);
  const data = new Uint8ClampedArray(new ArrayBuffer(64), 8, 24);
  const result = await encodeAspectTile(
    { width: 3, height: 2, data },
    "bitmap",
  );
  expect(result.data).toBe(fakeBitmap);
  expect((create.mock.calls[0][0] as FakeImageData).data).toBe(data);
});

test("png is a standalone buffer that can be transferred", async () => {
  const input = pixels(8, 8);
  const { data } = await encodeAspectTile(input, "png");
  const buffer = data as ArrayBuffer;
  const received = structuredClone(buffer, { transfer: [buffer] });
  expect(buffer.byteLength).toBe(0);
  expectPng(received, input);
});
