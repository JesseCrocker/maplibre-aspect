import AsyncCache from "./cache";
import { onAbort } from "./utils";

test("get()", async () => {
  const requests: { [_: string]: any } = {};
  const cache = new AsyncCache<number, number>(2);
  const getter = async (k: number) => {
    requests[k] = (requests[k] || 0) + 1;
    return k + 1;
  };
  expect(await cache.get(1, getter, new AbortController())).toBe(2);
  expect(await cache.get(1, getter, new AbortController())).toBe(2);
  expect(requests).toEqual({ 1: 1 });

  expect(await cache.get(2, getter, new AbortController())).toBe(3);
  expect(await cache.get(2, getter, new AbortController())).toBe(3);
  expect(await cache.get(1, getter, new AbortController())).toBe(2);
  expect(requests).toEqual({ 1: 1, 2: 1 });

  // prunes 2 (not 1) because 2 was most recently accessed
  expect(await cache.get(3, getter, new AbortController())).toBe(4);
  expect(await cache.get(3, getter, new AbortController())).toBe(4);
  expect(await cache.get(1, getter, new AbortController())).toBe(2);
  expect(await cache.get(2, getter, new AbortController())).toBe(3);
  expect(requests).toEqual({ 1: 1, 2: 2, 3: 1 });
});

function cancel(action: () => void): AbortController {
  const ab = new AbortController();
  onAbort(ab, action);
  return ab;
}

test("getCancelable()", () => {
  let canceledUnderlying = false;
  const cache = new AsyncCache(2);
  const abortController1 = new AbortController();
  const abortController2 = new AbortController();
  const abortController3 = new AbortController();
  function supplier(key: any, ab2?: AbortController) {
    onAbort(ab2, () => (canceledUnderlying = true));
    return new Promise(() => {});
  }
  cache.get(1, supplier, abortController1);
  cache.get(1, supplier, abortController2);
  cache.get(1, supplier, abortController3);
  expect(canceledUnderlying).toBeFalsy();
  expect(cache.size()).toBe(1);

  abortController1.abort();
  expect(canceledUnderlying).toBeFalsy();
  expect(cache.size()).toBe(1);

  abortController2.abort();
  expect(canceledUnderlying).toBeFalsy();
  expect(cache.size()).toBe(1);

  abortController3.abort();
  expect(canceledUnderlying).toBeTruthy();
  expect(cache.size()).toBe(0);
});

test("dont cache failures", async () => {
  const cache = new AsyncCache(2);
  let reject: (e: Error) => void = () => {};
  const abortController1 = cancel(() => {
    throw new Error();
  });
  const abortController2 = cancel(() => {
    throw new Error();
  });
  const result = cache.get(
    1,
    () =>
      new Promise((_, rej) => {
        reject = rej;
      }),
    abortController1,
  );
  const error = new Error();
  reject(error);
  await expect(result).rejects.toThrow(error);
  let resolve: (any: any) => void = () => {};
  const result2 = cache.get(
    1,
    () =>
      new Promise((res) => {
        resolve = res;
      }),
    abortController2,
  );
  resolve("ok!");
  await expect(result2).resolves.toBe("ok!");
});

test("a late rejection of an aborted entry does not evict a newer entry for the same key", async () => {
  const cache = new AsyncCache<number, string>(10);
  let rejectFirst: (e: Error) => void = () => {};
  const abortController = new AbortController();
  const first = cache.get(
    1,
    () => new Promise<string>((_, rej) => (rejectFirst = rej)),
    abortController,
  );
  first.catch(() => {});
  // the only consumer aborts, so the entry is removed, but its supplier only rejects later
  abortController.abort();
  expect(cache.size()).toBe(0);

  const supplier = jest.fn(async () => "second");
  expect(await cache.get(1, supplier, new AbortController())).toBe("second");
  rejectFirst(new Error("canceled"));
  await expect(first).rejects.toThrow("canceled");

  expect(cache.size()).toBe(1);
  expect(await cache.get(1, supplier, new AbortController())).toBe("second");
  expect(supplier).toHaveBeenCalledTimes(1);
});

test("aborting the consumers of an evicted entry does not evict a newer entry for the same key", async () => {
  const cache = new AsyncCache<number, string>(1);
  const abortController = new AbortController();
  cache.get(1, () => new Promise<string>(() => {}), abortController);
  // pushes out the pending entry for 1 while it still has a consumer
  await cache.get(2, async () => "two", new AbortController());
  const supplier = jest.fn(async () => "one");
  expect(await cache.get(1, supplier, new AbortController())).toBe("one");

  abortController.abort();
  expect(await cache.get(1, supplier, new AbortController())).toBe("one");
  expect(supplier).toHaveBeenCalledTimes(1);
});

test("an already aborted request neither creates nor joins an entry", async () => {
  const cache = new AsyncCache<number, string>(10);
  const aborted = new AbortController();
  aborted.abort();
  const supplier = jest.fn(() => new Promise<string>(() => {}));
  await expect(cache.get(1, supplier, aborted)).rejects.toThrow("aborted");
  expect(supplier).not.toHaveBeenCalled();
  expect(cache.size()).toBe(0);

  // an aborted request that tries to join an entry does not keep it from being canceled with its last consumer
  let canceledUnderlying = false;
  const live = new AbortController();
  cache.get(
    2,
    (_, abortController) => {
      onAbort(abortController, () => (canceledUnderlying = true));
      return new Promise<string>(() => {});
    },
    live,
  );
  await expect(cache.get(2, supplier, aborted)).rejects.toThrow("aborted");
  live.abort();
  expect(canceledUnderlying).toBe(true);
  expect(cache.size()).toBe(0);
});

describe("a request aborted after the value loaded", () => {
  test("keeps the value cached", async () => {
    let canceledUnderlying = false;
    let requests = 0;
    const cache = new AsyncCache<number, number>(2);
    const supplier = (key: number, abortController: AbortController) => {
      requests++;
      onAbort(abortController, () => (canceledUnderlying = true));
      return Promise.resolve(key + 1);
    };
    const abortController = new AbortController();
    expect(await cache.get(1, supplier, abortController)).toBe(2);
    // like a tile that has this DEM tile but still waits for its neighbors when maplibre aborts it
    abortController.abort();
    expect(canceledUnderlying).toBe(false);
    expect(cache.size()).toBe(1);
    expect(await cache.get(1, supplier, new AbortController())).toBe(2);
    expect(requests).toBe(1);
  });

  test("keeps the value cached when every request that shares it is aborted", async () => {
    let requests = 0;
    const cache = new AsyncCache<number, number>(2);
    const supplier = async (key: number) => {
      requests++;
      return key + 1;
    };
    const first = new AbortController();
    const second = new AbortController();
    const values = Promise.all([
      cache.get(1, supplier, first),
      cache.get(1, supplier, second),
    ]);
    expect(await values).toEqual([2, 2]);
    first.abort();
    second.abort();
    expect(cache.size()).toBe(1);
    expect(await cache.get(1, supplier, new AbortController())).toBe(2);
    expect(requests).toBe(1);
  });

  test("still cancels the value while it loads", async () => {
    let canceledUnderlying = false;
    const cache = new AsyncCache<number, number>(2);
    const abortController = new AbortController();
    const value = cache.get(
      1,
      (_, shared) => {
        onAbort(shared, () => (canceledUnderlying = true));
        return new Promise(() => {});
      },
      abortController,
    );
    value.catch(() => {});
    abortController.abort();
    expect(canceledUnderlying).toBe(true);
    expect(cache.size()).toBe(0);
  });
});
