import { decodeImageModern, decodeImageVideoFrame } from "./decode-image";

const g = globalThis as any;

/** A terrarium pixel of 0 meters. */
const ZERO_METERS = [128, 0, 0, 255];

class FakeBitmap {
  width = 1;
  height = 1;
  close = jest.fn();
}

class FakeOffscreenCanvas {
  width = 0;
  height = 0;
  getContext() {
    return {
      drawImage: () => {},
      getImageData: () => ({ data: new Uint8ClampedArray(ZERO_METERS) }),
    };
  }
}

let bitmaps: FakeBitmap[];

beforeEach(() => {
  bitmaps = [];
  g.OffscreenCanvas = FakeOffscreenCanvas;
  g.createImageBitmap = jest.fn(async () => {
    const bitmap = new FakeBitmap();
    bitmaps.push(bitmap);
    return bitmap;
  });
});

afterEach(() => {
  delete g.OffscreenCanvas;
  delete g.createImageBitmap;
  delete g.VideoFrame;
});

const aborted = () => {
  const abortController = new AbortController();
  abortController.abort();
  return abortController;
};

describe("decodeImageModern", () => {
  test("closes the bitmap once it read the elevations", async () => {
    const tile = await decodeImageModern(
      new Blob([]),
      "terrarium",
      new AbortController(),
    );
    expect(Array.from(tile.data)).toEqual([0]);
    expect(bitmaps).toHaveLength(1);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
  });

  test("closes the bitmap of an aborted request", async () => {
    await decodeImageModern(new Blob([]), "terrarium", aborted());
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
  });
});

describe("decodeImageVideoFrame", () => {
  function fakeVideoFrame(format: string) {
    const frames: { close: jest.Mock }[] = [];
    g.VideoFrame = class {
      format = format;
      close = jest.fn();
      constructor() {
        frames.push(this);
      }
      allocationSize() {
        return 4;
      }
      async copyTo(data: Uint8ClampedArray) {
        data.set(ZERO_METERS);
      }
    };
    return frames;
  }

  test("closes the bitmap and the video frame once it read the elevations", async () => {
    const frames = fakeVideoFrame("RGBA");
    const tile = await decodeImageVideoFrame(
      new Blob([]),
      "terrarium",
      new AbortController(),
    );
    expect(Array.from(tile.data)).toEqual([0]);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
    expect(frames[0].close).toHaveBeenCalledTimes(1);
  });

  test("closes the bitmap after falling back to a canvas for an unknown format", async () => {
    fakeVideoFrame("I420");
    const tile = await decodeImageVideoFrame(
      new Blob([]),
      "terrarium",
      new AbortController(),
    );
    expect(Array.from(tile.data)).toEqual([0]);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
  });

  test("closes the bitmap of an aborted request", async () => {
    const frames = fakeVideoFrame("RGBA");
    await decodeImageVideoFrame(new Blob([]), "terrarium", aborted());
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
  });
});
