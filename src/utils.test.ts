import { abortable, closeBitmap, withTimeout } from "./utils";

const g = globalThis as any;

describe("withTimeout", () => {
  test("rejects right away when the request was already aborted", async () => {
    const abortController = new AbortController();
    abortController.abort();
    const never = new Promise<number>(() => {});
    await expect(withTimeout(1000, never, abortController)).rejects.toThrow(
      "aborted",
    );
    await expect(abortable(never, abortController)).rejects.toThrow("aborted");
  });

  test("does not report the rejection of a value it gave up on", async () => {
    const abortController = new AbortController();
    abortController.abort();
    const failed = Promise.reject(new Error("failed"));
    await expect(withTimeout(1000, failed, abortController)).rejects.toThrow(
      "aborted",
    );
  });

  test("rejects when aborted later", async () => {
    const abortController = new AbortController();
    const result = withTimeout(
      Infinity,
      new Promise(() => {}),
      abortController,
    );
    abortController.abort();
    await expect(result).rejects.toThrow("aborted");
  });
});

describe("closeBitmap", () => {
  class FakeBitmap {
    close = jest.fn();
  }
  beforeEach(() => (g.ImageBitmap = FakeBitmap));
  afterEach(() => delete g.ImageBitmap);

  test("closes an ImageBitmap", () => {
    const bitmap = new FakeBitmap();
    closeBitmap(bitmap);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  test("ignores anything else", () => {
    const notABitmap = { close: jest.fn() };
    closeBitmap(notABitmap);
    closeBitmap(new ArrayBuffer(1));
    closeBitmap(undefined);
    expect(notABitmap.close).not.toHaveBeenCalled();
  });

  test("works where ImageBitmap is not defined", () => {
    delete g.ImageBitmap;
    expect(() => closeBitmap({ close: () => {} })).not.toThrow();
  });
});
