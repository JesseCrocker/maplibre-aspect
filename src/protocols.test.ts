import {
  absoluteUrlTemplate,
  defaultGetTile,
  fetchHttpTile,
  fetchProtocolTile,
  getProtocolHandler,
  isCustomProtocol,
  registerMaplibre,
  registerProtocol,
  unregisterProtocol,
  urlScheme,
} from "./protocols";
import { isNotFound } from "./utils";

test("urlScheme and isCustomProtocol", () => {
  expect(urlScheme("https://example.com/{z}/{x}/{y}.png")).toBe("https");
  expect(urlScheme("dem-shared://{z}/{x}/{y}")).toBe("dem-shared");
  expect(
    urlScheme("pmtiles://https://example.com/dem.pmtiles/{z}/{x}/{y}"),
  ).toBe("pmtiles");
  expect(urlScheme("tiles/{z}/{x}/{y}.png")).toBeUndefined();
  expect(urlScheme("blob:https://example.com/abc")).toBeUndefined();

  expect(isCustomProtocol("https://example.com/{z}/{x}/{y}.png")).toBe(false);
  expect(isCustomProtocol("HTTP://example.com/{z}/{x}/{y}.png")).toBe(false);
  expect(isCustomProtocol("file:///tiles/{z}/{x}/{y}.png")).toBe(false);
  expect(isCustomProtocol("tiles/{z}/{x}/{y}.png")).toBe(false);
  expect(isCustomProtocol("dem-shared://{z}/{x}/{y}")).toBe(true);
  expect(
    isCustomProtocol("pmtiles://https://example.com/dem.pmtiles/{z}/{x}/{y}"),
  ).toBe(true);
});

test("schemes follow maplibre's rule, which allows any name before ://", () => {
  // maplibre-contour builds `${id}-shared` from any id, like these
  for (const scheme of ["my_dem-shared", "3dep-shared", "3d-shared", "a b"]) {
    expect(urlScheme(`${scheme}://{z}/{x}/{y}`)).toBe(scheme);
    expect(isCustomProtocol(`${scheme}://{z}/{x}/{y}`)).toBe(true);
  }
  // a relative url with :// in its query string or path has no scheme
  expect(urlScheme("dem.png?src=https://x/{z}/{x}/{y}")).toBeUndefined();
  expect(urlScheme("tiles/{z}/{x}/{y}.png?u=a://b")).toBeUndefined();
  expect(urlScheme("a#b://c")).toBeUndefined();
  expect(isCustomProtocol("dem.png?src=https://x/{z}/{x}/{y}")).toBe(false);
  expect(urlScheme("://{z}/{x}/{y}")).toBeUndefined();
  expect(urlScheme("blob:https://example.com/abc://")).toBeUndefined();
});

test("getProtocolHandler finds protocols whose names maplibre accepts", () => {
  const handler = jest.fn();
  registerProtocol("my_dem-shared", handler);
  expect(getProtocolHandler("my_dem-shared://1/2/3")).toBe(handler);
  const fromMaplibre = jest.fn();
  registerMaplibre({
    config: { REGISTERED_PROTOCOLS: { "3dep-shared": fromMaplibre } },
  });
  expect(getProtocolHandler("3dep-shared://1/2/3")).toBe(fromMaplibre);
});

test("unregisterProtocol only removes the handler it is given", () => {
  const first = jest.fn();
  const second = jest.fn();
  registerProtocol("unregister-test", first);
  unregisterProtocol("unregister-test", second);
  expect(getProtocolHandler("unregister-test://1/2/3")).toBe(first);
  unregisterProtocol("unregister-test", first);
  expect(getProtocolHandler("unregister-test://1/2/3")).toBeUndefined();
});

test("getProtocolHandler prefers the handlers maplibre knows about", () => {
  const own = jest.fn();
  const fromMaplibre = jest.fn();
  registerProtocol("prefer-test", own);
  expect(getProtocolHandler("prefer-test://1/2/3")).toBe(own);
  registerMaplibre({
    config: { REGISTERED_PROTOCOLS: { "prefer-test": fromMaplibre } },
  });
  expect(getProtocolHandler("prefer-test://1/2/3")).toBe(fromMaplibre);
  expect(getProtocolHandler("not-registered://1/2/3")).toBeUndefined();
  expect(getProtocolHandler("no-scheme")).toBeUndefined();
  // a maplibre global without `config` is fine
  registerMaplibre({});
  expect(getProtocolHandler("prefer-test://1/2/3")).toBe(fromMaplibre);
});

describe("fetchProtocolTile", () => {
  test("passes the url and abort signal, and wraps the data in a blob", async () => {
    const handler = jest.fn(async () => ({
      data: new Uint8Array([1, 2, 3]).buffer,
      cacheControl: "max-age=10",
      expires: new Date(0),
    }));
    registerProtocol("fetch-test", handler);
    const abortController = new AbortController();
    const result = await fetchProtocolTile(
      "fetch-test://1/2/3",
      abortController,
    );
    expect(handler).toHaveBeenCalledWith(
      { url: "fetch-test://1/2/3", type: "arrayBuffer" },
      abortController,
    );
    expect(result.data).toBeInstanceOf(Blob);
    expect(Array.from(new Uint8Array(await result.data.arrayBuffer()))).toEqual(
      [1, 2, 3],
    );
    expect(result.cacheControl).toBe("max-age=10");
    expect(result.expires).toBe("Thu, 01 Jan 1970 00:00:00 GMT");
  });

  test("accepts typed arrays and blobs", async () => {
    registerProtocol("typed-test", async () => ({
      data: new Uint8Array([4, 5]),
    }));
    registerProtocol("blob-test", async () => ({
      data: new Blob([new Uint8Array([6])]),
    }));
    const typed = await fetchProtocolTile(
      "typed-test://1/2/3",
      new AbortController(),
    );
    expect(Array.from(new Uint8Array(await typed.data.arrayBuffer()))).toEqual([
      4, 5,
    ]);
    const blob = await fetchProtocolTile(
      "blob-test://1/2/3",
      new AbortController(),
    );
    expect(blob.data.size).toBe(1);
  });

  test("no data is a 404", async () => {
    registerProtocol("empty-test", async () => ({ data: new ArrayBuffer(0) }));
    registerProtocol("null-test", async () => ({ data: null }));
    for (const scheme of ["empty-test", "null-test"]) {
      const error = await fetchProtocolTile(
        `${scheme}://1/2/3`,
        new AbortController(),
      ).catch((e) => e);
      expect(error.status).toBe(404);
      expect(isNotFound(error)).toBe(true);
    }
  });

  test("errors", async () => {
    await expect(
      fetchProtocolTile("missing-test://1/2/3", new AbortController()),
    ).rejects.toThrow(
      /No maplibre protocol is registered for missing-test:\/\/1\/2\/3/,
    );

    registerProtocol("v3-test", () => ({ cancel: () => {} }));
    await expect(
      fetchProtocolTile("v3-test://1/2/3", new AbortController()),
    ).rejects.toThrow(/did not return a promise/);

    registerProtocol("object-test", async () => ({ data: { not: "bytes" } }));
    await expect(
      fetchProtocolTile("object-test://1/2/3", new AbortController()),
    ).rejects.toThrow(/instead of the bytes of an image/);

    const notFound = Object.assign(new Error("Bad response: 404 for x"), {
      status: 404,
    });
    registerProtocol("not-found-test", async () => {
      throw notFound;
    });
    await expect(
      fetchProtocolTile("not-found-test://1/2/3", new AbortController()),
    ).rejects.toBe(notFound);

    const failure = Object.assign(new Error("boom"), { status: 500 });
    registerProtocol("reject-test", async () => {
      throw failure;
    });
    await expect(
      fetchProtocolTile("reject-test://1/2/3", new AbortController()),
    ).rejects.toBe(failure);
  });
});

test("fetchProtocolTile gives a 404 that lost its status back its status", async () => {
  // what maplibre-contour's shared DEM protocol rejects with in worker mode, after its actor dropped the status
  registerProtocol("contour-404-test", async () => {
    throw new Error("Error: Error: Bad response: 404 for https://e/1/2/3.png");
  });
  const error = await fetchProtocolTile(
    "contour-404-test://1/2/3",
    new AbortController(),
  ).catch((e) => e);
  expect(error.status).toBe(404);
  expect(error.message).toBe("Bad response: 404 for https://e/1/2/3.png");
});

describe("fetchHttpTile", () => {
  test("returns the body and caching headers", async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(new Uint8Array([7, 8]), {
          status: 200,
          headers: { "cache-control": "max-age=60", expires: "never" },
        }),
    ) as any;
    const abortController = new AbortController();
    const result = await fetchHttpTile(
      "https://example.com/1/2/3.png",
      abortController,
    );
    expect(global.fetch).toHaveBeenCalledWith("https://example.com/1/2/3.png", {
      signal: abortController.signal,
    });
    expect(result.data.size).toBe(2);
    expect(result.cacheControl).toBe("max-age=60");
    expect(result.expires).toBe("never");
  });

  test("a failed response carries its status", async () => {
    global.fetch = jest.fn(
      async () => new Response("nope", { status: 404 }),
    ) as any;
    const error = await fetchHttpTile(
      "https://example.com/1/2/3.png",
      new AbortController(),
    ).catch((e) => e);
    expect(error.message).toBe(
      "Bad response: 404 for https://example.com/1/2/3.png",
    );
    expect(error.status).toBe(404);
    expect(isNotFound(error)).toBe(true);
  });

  test("defaultGetTile routes by protocol", async () => {
    global.fetch = jest.fn(
      async () => new Response(new Uint8Array([1])),
    ) as any;
    registerProtocol("route-test", async () => ({
      data: new Uint8Array([1, 2]),
    }));
    expect(
      (await defaultGetTile("https://e/1/2/3", new AbortController())).data
        .size,
    ).toBe(1);
    expect(
      (await defaultGetTile("route-test://1/2/3", new AbortController())).data
        .size,
    ).toBe(2);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

test("isNotFound", () => {
  expect(isNotFound(Object.assign(new Error("x"), { status: 404 }))).toBe(true);
  // the status is lost when an error crosses maplibre-contour's worker boundary, but its message is not
  expect(
    isNotFound(new Error("Error: Bad response: 404 for https://e/1/404/3.png")),
  ).toBe(true);
  expect(
    isNotFound(new Error("Error: Bad response: 500 for https://e/1/404/3.png")),
  ).toBe(false);
  expect(isNotFound(Object.assign(new Error("x"), { status: 500 }))).toBe(
    false,
  );
  expect(isNotFound(undefined)).toBe(false);
  expect(isNotFound("Bad response: 404")).toBe(false);
});

describe("absoluteUrlTemplate", () => {
  const g = globalThis as any;
  afterEach(() => {
    delete g.location;
    delete g.document;
  });

  test("leaves absolute and custom protocol urls alone", () => {
    g.location = { href: "https://example.com/app/index.html" };
    expect(
      absoluteUrlTemplate("https://tiles.example.com/{z}/{x}/{y}.png"),
    ).toBe("https://tiles.example.com/{z}/{x}/{y}.png");
    expect(absoluteUrlTemplate("dem-shared://{z}/{x}/{y}")).toBe(
      "dem-shared://{z}/{x}/{y}",
    );
    expect(absoluteUrlTemplate("data:image/png;base64,abc")).toBe(
      "data:image/png;base64,abc",
    );
    expect(absoluteUrlTemplate("blob:https://example.com/abc")).toBe(
      "blob:https://example.com/abc",
    );
    // protocol names that maplibre accepts, like maplibre-contour's with an id of "my_dem"
    expect(absoluteUrlTemplate("my_dem-shared://{z}/{x}/{y}")).toBe(
      "my_dem-shared://{z}/{x}/{y}",
    );
    expect(absoluteUrlTemplate("3dep-shared://{z}/{x}/{y}")).toBe(
      "3dep-shared://{z}/{x}/{y}",
    );
  });

  test("resolves relative urls that have :// in their query string", () => {
    g.location = { href: "https://example.com/app/index.html" };
    expect(absoluteUrlTemplate("dem?src=https://x/{z}/{x}/{y}")).toBe(
      "https://example.com/app/dem?src=https://x/{z}/{x}/{y}",
    );
    expect(absoluteUrlTemplate("dem/{z}/{x}/{y}.png?src=a://b")).toBe(
      "https://example.com/app/dem/{z}/{x}/{y}.png?src=a://b",
    );
  });

  test("leaves urls alone outside of a browser", () => {
    expect(absoluteUrlTemplate("tiles/{z}/{x}/{y}.png")).toBe(
      "tiles/{z}/{x}/{y}.png",
    );
  });

  test("resolves relative urls against the page without escaping placeholders", () => {
    g.location = { href: "https://example.com/app/index.html?debug#12/1/2" };
    expect(absoluteUrlTemplate("tiles/{z}/{x}/{y}.png")).toBe(
      "https://example.com/app/tiles/{z}/{x}/{y}.png",
    );
    expect(absoluteUrlTemplate("/tiles/{z}/{x}/{y}.png")).toBe(
      "https://example.com/tiles/{z}/{x}/{y}.png",
    );
    expect(absoluteUrlTemplate("../dem/{z}/{x}/{y}.webp")).toBe(
      "https://example.com/dem/{z}/{x}/{y}.webp",
    );
    expect(absoluteUrlTemplate("{z}/{x}/{y}.png")).toBe(
      "https://example.com/app/{z}/{x}/{y}.png",
    );
    expect(absoluteUrlTemplate("//cdn.example.com/{z}/{x}/{y}.png")).toBe(
      "https://cdn.example.com/{z}/{x}/{y}.png",
    );
    expect(absoluteUrlTemplate("dem.png?z={z}&x={x}&y={y}")).toBe(
      "https://example.com/app/dem.png?z={z}&x={x}&y={y}",
    );
  });

  test("uses the document base url", () => {
    g.location = { href: "https://example.com/app/index.html" };
    g.document = { baseURI: "https://example.com/base/" };
    expect(absoluteUrlTemplate("tiles/{z}/{x}/{y}.png")).toBe(
      "https://example.com/base/tiles/{z}/{x}/{y}.png",
    );
  });
});
