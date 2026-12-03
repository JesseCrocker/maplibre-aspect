import fs from "fs";
import path from "path";
import { PNG } from "pngjs";
import mlcontour from "maplibre-contour";
import Actor from "./actor";
import WorkerDispatch from "./worker-dispatch";
import { AspectSource } from "./aspect-source";
import { LocalDemManager } from "./local-dem-manager";
import RemoteDemManager, { MainThreadDispatch } from "./remote-dem-manager";
import { getProtocolHandler } from "./protocols";
import { colorSchemes } from "./color-scheme";
import { parseColor } from "./color";
import type { DemTile, RGBA, Timing } from "./types";

/** Width of the fake DEM tiles. */
const W = 4;
/** Elevation change per DEM pixel going east, about a 5 degree slope at zoom 12 near the equator. */
const STEP = 214;

/**
 * The fake DEM is a plane that descends to the east, so every slope faces east. The fake fetch puts the tile
 * coordinates in the response body and the fake decoder turns them back into elevations.
 */
function elevation(z: number, globalX: number): number {
  // anchor the plane at the tile column the tests look at, so elevations stay within the valid range
  const origin = 2048 * W * 2 ** (z - 12);
  return 6000 - (globalX - origin) * STEP * 2 ** (12 - z);
}

jest.mock("./decode-image", () => async (blob: Blob): Promise<DemTile> => {
  const text = await blob.text();
  const [, z, x] = /(\d+)\/(\d+)\/(\d+)/.exec(text)!.map(Number);
  const data = new Float32Array(W * W);
  for (let py = 0; py < W; py++) {
    for (let px = 0; px < W; px++) {
      data[py * W + px] = elevation(z, x * W + px);
    }
  }
  return { width: W, height: W, data };
});

type FetchMock = jest.Mock<Promise<Response>, [string]>;

function mockFetch(notFound: (url: string) => boolean = () => false) {
  const mock: FetchMock = jest.fn(async (url: string) =>
    notFound(url)
      ? new Response("not found", { status: 404 })
      : new Response(new Blob([url]), { status: 200 }),
  );
  global.fetch = mock as any;
  return mock;
}

function fakeWorkerPair() {
  const remote = new WorkerDispatch();
  const local = new MainThreadDispatch();
  const workerFromMainThread: Worker = {} as any as Worker;
  const mainThreadFromWorker: Worker = {} as any as Worker;
  workerFromMainThread.postMessage = (data) =>
    mainThreadFromWorker?.onmessage?.({ data } as any);
  mainThreadFromWorker.postMessage = (data) =>
    workerFromMainThread?.onmessage?.({ data } as any);
  const mainActor = new Actor<WorkerDispatch>(workerFromMainThread, local);
  remote.mainThread = new Actor<MainThreadDispatch>(
    mainThreadFromWorker,
    remote,
  );
  return Object.assign(mainActor, { remote });
}

function fakeMaplibre() {
  const REGISTERED_PROTOCOLS: { [id: string]: any } = {};
  return {
    config: { REGISTERED_PROTOCOLS },
    addProtocol: (id: string, handler: any) => {
      REGISTERED_PROTOCOLS[id] = handler;
    },
    removeProtocol: jest.fn((id: string) => {
      delete REGISTERED_PROTOCOLS[id];
    }),
  };
}

function decodePng(buffer: ArrayBuffer): {
  width: number;
  height: number;
  pixels: RGBA[];
} {
  const png = PNG.sync.read(Buffer.from(buffer));
  const pixels: RGBA[] = [];
  for (let i = 0; i < png.data.length; i += 4) {
    pixels.push([
      png.data[i],
      png.data[i + 1],
      png.data[i + 2],
      png.data[i + 3],
    ]);
  }
  return { width: png.width, height: png.height, pixels };
}

const EAST = parseColor("#ffff00");

async function getPng(
  source: AspectSource,
  z: number,
  x: number,
  y: number,
  options?: Parameters<AspectSource["aspectProtocolUrl"]>[0],
) {
  const url = source
    .aspectProtocolUrl(options)
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
  const response = await source.aspectProtocolV4(
    { url, type: "arrayBuffer" },
    new AbortController(),
  );
  expect(response.data).toBeInstanceOf(ArrayBuffer);
  return decodePng(response.data as ArrayBuffer);
}

function tileUrl(template: string, z: number, x: number, y: number) {
  return template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

/** Whether a promise is still pending after everything else that is ready to run. */
async function isPending(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  return !settled;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe.each([
  ["local", false],
  ["worker", true],
])("%s manager", (_, worker) => {
  const makeSource = (
    options: Partial<ConstructorParameters<typeof AspectSource>[0]> = {},
  ) =>
    new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
      ...options,
    });

  test("renders an east-facing plane with the default colors", async () => {
    const fetch = mockFetch();
    const source = makeSource();
    const { width, height, pixels } = await getPng(source, 12, 2048, 2047);
    expect(width).toBe(W);
    expect(height).toBe(W);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    // the tile and its 8 neighbors
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(fetch.mock.calls.map(([url]) => url)).toContain(
      "https://example.com/12/2048/2047.png",
    );
  });

  test("uses custom colors and the flat color", async () => {
    mockFetch();
    const source = makeSource();
    const ramp = await getPng(source, 12, 2048, 2047, {
      colors: {
        type: "ramp",
        stops: [
          [0, "black"],
          [180, "white"],
        ],
      },
    });
    // 90 degrees is half way between black and white
    expect(ramp.pixels[0]).toEqual([128, 128, 128, 255]);

    const flat = await getPng(source, 12, 2048, 2047, {
      flatColor: "rgba(1, 2, 3, 0.5)",
      minSlope: 10,
    });
    expect(flat.pixels.every((p) => p.join() === "1,2,3,128")).toBe(true);
  });

  test("overzooms past the DEM maxzoom with smoothly upsampled output", async () => {
    const fetch = mockFetch();
    const source = makeSource();
    const { width, pixels } = await getPng(source, 14, 2048 * 4 + 1, 2047 * 4);
    // the z14 tile covers a quarter of a z12 DEM tile, upsampled back to the DEM tile size
    expect(width).toBe(W);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(fetch.mock.calls.every(([url]) => url.includes("/12/"))).toBe(true);
  });

  test.each([1, W - 2])(
    "overzoomed tiles at DEM column %i read their border from the right tiles",
    async (column) => {
      mockFetch();
      const source = makeSource();
      // z14 tiles cover 1 pixel of the 4 pixel z12 DEM tiles. A ramp from black at 0 to white at 180 shows any
      // error in the aspect, which is exactly 90 everywhere, as a shade other than 50% gray.
      const { pixels } = await getPng(source, 14, 2048 * 4 + column, 2047 * 4, {
        colors: {
          type: "ramp",
          stops: [
            [0, "black"],
            [180, "white"],
          ],
        },
      });
      for (const pixel of pixels) {
        expect(pixel).toEqual([128, 128, 128, 255]);
      }
    },
  );

  test("renders tiles that cover less than one DEM pixel", async () => {
    mockFetch();
    const source = makeSource();
    // z12 + 5: the tile covers 1/32 of a DEM tile that is 4 pixels wide
    const { width, pixels } = await getPng(
      source,
      17,
      2048 * 32 + 7,
      2047 * 32 + 30,
    );
    expect(width).toBe(W);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
  });

  test("sparse source falls back to lower zooms and remembers missing tiles", async () => {
    const fetch = mockFetch((url) => /\/1[3-9]\//.test(url));
    const source = makeSource({ maxzoom: 17, sparse: true });
    const { width, pixels } = await getPng(source, 14, 2048 * 4, 2047 * 4);
    // a quarter of the z12 tile, upsampled back to the DEM tile size
    expect(width).toBe(W);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(fetch.mock.calls.map(([url]) => url)).toContain(
      "https://example.com/12/2048/2047.png",
    );
    const missing = fetch.mock.calls.filter(([url]) => /\/1[34]\//.test(url));
    expect(missing.length).toBeGreaterThan(0);

    fetch.mockClear();
    await getPng(source, 14, 2048 * 4, 2047 * 4);
    // the missing z14 and z13 tiles are not requested again
    expect(fetch.mock.calls.filter(([url]) => /\/1[34]\//.test(url))).toEqual(
      [],
    );
  });

  test("sparse source with no data at all renders a transparent tile", async () => {
    mockFetch(() => true);
    const source = makeSource({ sparse: true, minzoom: 10 });
    const { width, pixels } = await getPng(source, 12, 2048, 2047);
    expect(width).toBe(1);
    expect(pixels).toEqual([[0, 0, 0, 0]]);
  });

  test("a missing DEM tile fails the tile when the source is not sparse", async () => {
    mockFetch(() => true);
    const source = makeSource();
    await expect(getPng(source, 12, 2048, 2047)).rejects.toThrow(/404/);
  });

  test("shared DEM protocol serves the cached DEM tile bytes", async () => {
    const fetch = mockFetch();
    const source = makeSource();
    await getPng(source, 12, 2048, 2047);
    const url = source.sharedDemProtocolUrl
      .replace("{z}", "12")
      .replace("{x}", "2048")
      .replace("{y}", "2047");
    const result = await source.sharedDemProtocolV4(
      { url, type: "arrayBuffer" },
      new AbortController(),
    );
    expect(new TextDecoder().decode(result.data as ArrayBuffer)).toBe(
      "https://example.com/12/2048/2047.png",
    );
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  test("sparse shared DEM protocol builds missing tiles from lower zooms", async () => {
    const fetch = mockFetch((url) => /\/1[3-9]\//.test(url));
    const source = makeSource({ maxzoom: 17, sparse: true });
    const url = source.sharedDemProtocolUrl
      .replace("{z}", "14")
      .replace("{x}", String(2048 * 4))
      .replace("{y}", String(2047 * 4));
    const result = await source.sharedDemProtocolV4(
      { url, type: "arrayBuffer" },
      new AbortController(),
    );
    const png = PNG.sync.read(Buffer.from(result.data as ArrayBuffer));
    expect(png.width).toBe(W);
    expect(png.height).toBe(W);
    for (let oy = 0; oy < W; oy++) {
      for (let ox = 0; ox < W; ox++) {
        const i = (oy * W + ox) * 4;
        const decoded =
          png.data[i] * 256 + png.data[i + 1] + png.data[i + 2] / 256 - 32768;
        // pixel centers of the z14 tile, in pixels of the z12 tile it is a quarter of
        const px = (ox + 0.5) / 4 - 0.5;
        expect(decoded).toBeCloseTo(6000 - px * STEP, 1);
        expect(png.data[i + 3]).toBe(255);
      }
    }
    expect(fetch.mock.calls.map(([url]) => url)).toContain(
      "https://example.com/12/2048/2047.png",
    );
  });

  test("shared DEM protocol of a source that is not sparse passes 404s on", async () => {
    mockFetch((url) => /\/13\//.test(url));
    const source = makeSource({ maxzoom: 13 });
    const url = source.sharedDemProtocolUrl
      .replace("{z}", "13")
      .replace("{x}", "1")
      .replace("{y}", "1");
    await expect(
      source.sharedDemProtocolV4(
        { url, type: "arrayBuffer" },
        new AbortController(),
      ),
    ).rejects.toThrow(/404/);
  });

  test("getAspectTile and getDemTile", async () => {
    mockFetch();
    const source = makeSource();
    const pixels = await source.getAspectTile(12, 2048, 2047, {
      colors: colorSchemes.fourDirections,
    });
    expect(pixels.width).toBe(W);
    expect(Array.from(pixels.data.slice(0, 4))).toEqual(parseColor("#33a02c"));
    const dem = await source.getDemTile(12, 2048, 2047);
    expect(dem.width).toBe(W);
    expect(dem.data[0]).toBe(6000);
  });

  test("reports timings", async () => {
    mockFetch();
    const source = makeSource();
    const timings: Timing[] = [];
    source.onTiming((timing) => timings.push(timing));
    await getPng(source, 12, 2048, 2047);
    expect(timings).toHaveLength(1);
    expect(timings[0].error).toBeUndefined();
    expect(timings[0].tilesUsed).toBeGreaterThanOrEqual(9);
    expect(timings[0].duration).toBeGreaterThanOrEqual(0);
    expect(timings[0].url).toMatch(/^aspect\d*-raster:\/\/12\/2048\/2047\?/);
  });
});

test("returns an ImageBitmap for maplibre image requests when available", async () => {
  mockFetch();
  const g = globalThis as any;
  const bitmap = { width: W, height: W, close: () => {} };
  g.ImageData = class {
    constructor(
      public data: Uint8ClampedArray,
      public width: number,
      public height: number,
    ) {}
  };
  g.createImageBitmap = jest.fn(async () => bitmap);
  try {
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    const url = source
      .aspectProtocolUrl()
      .replace("{z}/{x}/{y}", "12/2048/2047");
    const response = await source.aspectProtocolV4(
      { url, type: "image" },
      new AbortController(),
    );
    expect(response.data).toBe(bitmap);
  } finally {
    delete g.ImageData;
    delete g.createImageBitmap;
  }
});

test("maplibre v3 callback protocol gets PNG bytes", async () => {
  mockFetch();
  const source = new AspectSource({
    url: "https://example.com/{z}/{x}/{y}.png",
    maxzoom: 12,
    worker: false,
  });
  const url = source.aspectProtocolUrl().replace("{z}/{x}/{y}", "12/2048/2047");
  const data = await new Promise<ArrayBuffer>((resolve, reject) =>
    source.aspectProtocol({ url, type: "image" }, (error, result) =>
      error ? reject(error) : resolve(result),
    ),
  );
  expect(decodePng(data).pixels[0]).toEqual(EAST);
});

describe("setupMaplibre", () => {
  test("refuses to replace a protocol that maplibre-contour registered with the same id", () => {
    const maplibre = fakeMaplibre();
    const demSource = new mlcontour.DemSource({
      id: "clash",
      url: "https://contour.example.com/{z}/{x}/{y}.png",
      encoding: "terrarium",
      maxzoom: 12,
      worker: false,
    });
    demSource.setupMaplibre(maplibre as any);
    const contourProtocol =
      maplibre.config.REGISTERED_PROTOCOLS["clash-shared"];
    expect(contourProtocol).toBeDefined();
    const source = new AspectSource({
      id: "clash",
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    expect(source.sharedDemProtocolId).toBe("clash-shared");
    expect(() => source.setupMaplibre(maplibre)).toThrow(
      /"clash-shared" protocol.*different id/,
    );
    expect(maplibre.config.REGISTERED_PROTOCOLS["clash-shared"]).toBe(
      contourProtocol,
    );
    expect(
      maplibre.config.REGISTERED_PROTOCOLS["clash-raster"],
    ).toBeUndefined();
    expect(getProtocolHandler("clash-raster://1/2/3")).toBeUndefined();
    source.remove();
  });

  test("can be called again with the same maplibre", () => {
    const maplibre = fakeMaplibre();
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    source.setupMaplibre(maplibre);
    expect(() => source.setupMaplibre(maplibre)).not.toThrow();
    expect(maplibre.config.REGISTERED_PROTOCOLS[source.aspectProtocolId]).toBe(
      source.aspectProtocol,
    );
    source.remove();
  });
});

test("getAspectTile rejects invalid options instead of throwing", async () => {
  const source = new AspectSource({
    url: "https://example.com/{z}/{x}/{y}.png",
    maxzoom: 12,
    worker: false,
  });
  let result: Promise<unknown> | undefined;
  expect(() => {
    result = source.getAspectTile(12, 2048, 2047, { minSlope: 95 });
  }).not.toThrow();
  await expect(result).rejects.toThrow(/minSlope/);
});

describe.each([
  ["local", false],
  ["worker", true],
])("aborted requests, %s", (_, worker) => {
  const makeSource = () =>
    new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
  const aborted = () => {
    const abortController = new AbortController();
    abortController.abort();
    return abortController;
  };

  test("a request that is already aborted does no work", async () => {
    const fetch = mockFetch();
    const source = makeSource();
    const fetchAspectTile = jest.spyOn(source.manager, "fetchAspectTile");
    const fetchSharedDemTile = jest.spyOn(source.manager, "fetchSharedDemTile");
    const url = (template: string) => tileUrl(template, 12, 2048, 2047);
    await expect(
      source.aspectProtocolV4(
        { url: url(source.aspectProtocolUrl()), type: "image" },
        aborted(),
      ),
    ).rejects.toThrow("aborted");
    await expect(
      source.sharedDemProtocolV4(
        { url: url(source.sharedDemProtocolUrl), type: "arrayBuffer" },
        aborted(),
      ),
    ).rejects.toThrow("aborted");
    expect(fetchAspectTile).not.toHaveBeenCalled();
    expect(fetchSharedDemTile).not.toHaveBeenCalled();
    // outside of maplibre too, where the request reaches the worker
    await expect(
      source.getAspectTile(12, 2048, 2047, undefined, aborted()),
    ).rejects.toThrow("aborted");
    await expect(source.getDemTile(12, 2048, 2047, aborted())).rejects.toThrow(
      "aborted",
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetch).not.toHaveBeenCalled();
  });

  test("a tile aborted while its bitmap is created closes the bitmap", async () => {
    mockFetch();
    const g = globalThis as any;
    class FakeBitmap {
      width = W;
      height = W;
      close = jest.fn();
    }
    let finish: () => void = () => {};
    const bitmap = new FakeBitmap();
    g.ImageBitmap = FakeBitmap;
    g.ImageData = class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    };
    g.createImageBitmap = jest.fn(
      () => new Promise((resolve) => (finish = () => resolve(bitmap))),
    );
    try {
      const source = makeSource();
      const abortController = new AbortController();
      const tile = source.aspectProtocolV4(
        {
          url: tileUrl(source.aspectProtocolUrl(), 12, 2048, 2047),
          type: "image",
        },
        abortController,
      );
      tile.catch(() => {});
      for (let i = 0; i < 100 && !g.createImageBitmap.mock.calls.length; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      expect(g.createImageBitmap).toHaveBeenCalledTimes(1);
      abortController.abort();
      await expect(tile).rejects.toThrow("aborted");
      expect(bitmap.close).not.toHaveBeenCalled();
      finish();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(bitmap.close).toHaveBeenCalledTimes(1);
    } finally {
      delete g.ImageBitmap;
      delete g.ImageData;
      delete g.createImageBitmap;
    }
  });

  test("a tile that was not aborted keeps its bitmap open", async () => {
    mockFetch();
    const g = globalThis as any;
    class FakeBitmap {
      width = W;
      height = W;
      close = jest.fn();
    }
    const bitmap = new FakeBitmap();
    g.ImageBitmap = FakeBitmap;
    g.ImageData = class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    };
    g.createImageBitmap = jest.fn(async () => bitmap);
    try {
      const source = makeSource();
      const response = await source.aspectProtocolV4(
        {
          url: tileUrl(source.aspectProtocolUrl(), 12, 2048, 2047),
          type: "image",
        },
        new AbortController(),
      );
      expect(response.data).toBe(bitmap);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(bitmap.close).not.toHaveBeenCalled();
    } finally {
      delete g.ImageBitmap;
      delete g.ImageData;
      delete g.createImageBitmap;
    }
  });
});

test("aspectProtocolUrl validates and encodes options", () => {
  const source = new AspectSource({
    url: "https://example.com/{z}/{x}/{y}.png",
    maxzoom: 12,
    worker: false,
  });
  const url = source.aspectProtocolUrl({ colors: colorSchemes.hueWheel });
  expect(url).toMatch(/^aspect\d*-raster:\/\/\{z\}\/\{x\}\/\{y\}\?/);
  expect(url.replace("{z}/{x}/{y}", "")).not.toMatch(/[{}]/);
  expect(() =>
    source.aspectProtocolUrl({
      colors: { type: "ramp", colors: ["nope", "red"] },
    }),
  ).toThrow(/nope/);
});

test("protocol ids are unique per source", () => {
  const a = new AspectSource({
    url: "https://a/{z}/{x}/{y}",
    maxzoom: 1,
    worker: false,
  });
  const b = new AspectSource({
    url: "https://b/{z}/{x}/{y}",
    maxzoom: 1,
    worker: false,
  });
  expect(a.aspectProtocolId).not.toBe(b.aspectProtocolId);
  expect(a.sharedDemProtocolId).not.toBe(b.sharedDemProtocolId);
  const custom = new AspectSource({
    id: "slopes",
    url: "https://c/{z}/{x}/{y}",
    maxzoom: 1,
    worker: false,
  });
  expect(custom.sharedDemProtocolUrl).toBe("slopes-shared://{z}/{x}/{y}");
  expect(custom.aspectProtocolUrlBase).toBe("slopes-raster://{z}/{x}/{y}");
});

describe.each([
  ["local", false],
  ["worker", true],
])("using maplibre-contour's shared DEM protocol, %s", (_, worker) => {
  test("renders aspect from the contour source's cached tiles", async () => {
    const fetch = mockFetch();
    const maplibre = fakeMaplibre();
    const demSource = new mlcontour.DemSource({
      url: "https://contour.example.com/{z}/{x}/{y}.png",
      encoding: "terrarium",
      maxzoom: 12,
      worker: false,
    });
    demSource.setupMaplibre(maplibre as any);
    const source = new AspectSource({
      url: demSource.sharedDemProtocolUrl,
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    source.setupMaplibre(maplibre);
    expect(maplibre.config.REGISTERED_PROTOCOLS[source.aspectProtocolId]).toBe(
      source.aspectProtocol,
    );
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(
      fetch.mock.calls.every(([url]) =>
        url.startsWith("https://contour.example.com/12/"),
      ),
    ).toBe(true);

    // contour serves later requests for the same DEM tiles from its cache
    const contourTile = await demSource.sharedDemProtocolV4(
      {
        url: demSource.sharedDemProtocolUrl
          .replace("{z}", "12")
          .replace("{x}", "2048")
          .replace("{y}", "2047"),
      },
      new AbortController(),
    );
    expect(new TextDecoder().decode(contourTile.data)).toBe(
      "https://contour.example.com/12/2048/2047.png",
    );
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  test("an AspectSource with the same id as the contour source does not replace contour's protocol", async () => {
    mockFetch();
    const maplibre = fakeMaplibre();
    const id = `same-id-${worker ? "worker" : "local"}`;
    const demSource = new mlcontour.DemSource({
      id,
      url: "https://contour.example.com/{z}/{x}/{y}.png",
      encoding: "terrarium",
      maxzoom: 12,
      worker: false,
    });
    demSource.setupMaplibre(maplibre as any);
    expect(demSource.sharedDemProtocolUrl).toBe(`${id}-shared://{z}/{x}/{y}`);
    const contourProtocol =
      maplibre.config.REGISTERED_PROTOCOLS[`${id}-shared`];
    const source = new AspectSource({
      id,
      url: demSource.sharedDemProtocolUrl,
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    expect(source.sharedDemProtocolId).toBe(`${id}1-shared`);
    expect(source.aspectProtocolId).toBe(`${id}1-raster`);
    source.setupMaplibre(maplibre);
    expect(maplibre.config.REGISTERED_PROTOCOLS[`${id}-shared`]).toBe(
      contourProtocol,
    );
    // renders from contour's tiles instead of waiting on its own protocol until the request times out
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
  });

  test("a sparse source falls back when contour's protocol answers 404", async () => {
    mockFetch((url) => /\/1[3-9]\//.test(url));
    const maplibre = fakeMaplibre();
    const demSource = new mlcontour.DemSource({
      url: "https://contour.example.com/{z}/{x}/{y}.png",
      encoding: "terrarium",
      maxzoom: 14,
      worker: false,
    });
    demSource.setupMaplibre(maplibre as any);
    const source = new AspectSource({
      url: demSource.sharedDemProtocolUrl,
      maxzoom: 14,
      sparse: true,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    source.setupMaplibre(maplibre);
    const { width, pixels } = await getPng(source, 14, 2048 * 4, 2047 * 4);
    expect(width).toBe(W);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
  });
});

test("a protocol that resolves with no data counts as a missing tile", async () => {
  mockFetch();
  const maplibre = fakeMaplibre();
  maplibre.addProtocol("fake-pmtiles", async (request: { url: string }) => {
    const [, z] = /:\/\/(\d+)/.exec(request.url)!.map(Number);
    return {
      data: z > 12 ? null : new TextEncoder().encode(request.url).buffer,
    };
  });
  const source = new AspectSource({
    url: "fake-pmtiles://{z}/{x}/{y}",
    maxzoom: 13,
    sparse: true,
    worker: true,
    actor: fakeWorkerPair(),
  });
  source.setupMaplibre(maplibre);
  const { width, pixels } = await getPng(source, 13, 2048 * 2, 2047 * 2);
  expect(width).toBe(W);
  expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
});

test("an unregistered protocol fails with a helpful error", async () => {
  const source = new AspectSource({
    url: "nothing-registered://{z}/{x}/{y}",
    maxzoom: 12,
    worker: false,
  });
  await expect(getPng(source, 12, 2048, 2047)).rejects.toThrow(
    /No maplibre protocol is registered for nothing-registered:\/\/12\//,
  );
});

describe.each([
  ["local", false],
  ["worker", true],
])("protocol names maplibre accepts, %s", (_, worker) => {
  const g = globalThis as any;
  afterEach(() => {
    delete g.location;
  });

  test("uses maplibre-contour's protocol when its id has an underscore", async () => {
    g.location = { href: "https://example.com/app/index.html" };
    const fetch = mockFetch();
    const maplibre = fakeMaplibre();
    const demSource = new mlcontour.DemSource({
      id: "my_dem",
      url: "https://contour.example.com/{z}/{x}/{y}.png",
      encoding: "terrarium",
      maxzoom: 12,
      worker: false,
    });
    demSource.setupMaplibre(maplibre as any);
    expect(demSource.sharedDemProtocolUrl).toMatch(
      /^my_dem\d*-shared:\/\/\{z\}\/\{x\}\/\{y\}$/,
    );
    const source = new AspectSource({
      url: demSource.sharedDemProtocolUrl,
      maxzoom: 12,
      sparse: true,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    source.setupMaplibre(maplibre);
    const { width, pixels } = await getPng(source, 12, 2048, 2047);
    expect(width).toBe(W);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(
      fetch.mock.calls.every(([url]) =>
        url.startsWith("https://contour.example.com/12/"),
      ),
    ).toBe(true);
  });

  test("uses a protocol whose name starts with a digit", async () => {
    g.location = { href: "https://example.com/app/index.html" };
    const fetch = mockFetch();
    const maplibre = fakeMaplibre();
    const handler = jest.fn(async (request: { url: string }) => ({
      data: new TextEncoder().encode(request.url).buffer,
    }));
    maplibre.addProtocol("3dep-shared", handler);
    const source = new AspectSource({
      url: "3dep-shared://{z}/{x}/{y}",
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    source.setupMaplibre(maplibre);
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(handler).toHaveBeenCalledTimes(9);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe.each([
  ["local", false],
  ["worker", true],
])("a 404 from another plugin's protocol, %s", (_, worker) => {
  test("reaches maplibre as a 404 even when it lost its status", async () => {
    const maplibre = fakeMaplibre();
    // what maplibre-contour's shared DEM protocol rejects with for a missing tile in worker mode
    maplibre.addProtocol("lost-status", async (request: { url: string }) => {
      throw new Error(`Error: Error: Bad response: 404 for ${request.url}`);
    });
    const source = new AspectSource({
      url: "lost-status://{z}/{x}/{y}",
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    source.setupMaplibre(maplibre);
    const error = await getPng(source, 12, 2048, 2047).catch((e) => e);
    expect(error.status).toBe(404);
    expect(error.message).toMatch(
      /^Bad response: 404 for lost-status:\/\/12\//,
    );
  });
});

describe.each([
  ["local", false],
  ["worker", true],
])("getDemTile, %s", (_, worker) => {
  test("returns a copy that the caller can change or transfer", async () => {
    mockFetch();
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker,
      actor: worker ? fakeWorkerPair() : undefined,
    });
    const first = await source.getDemTile(12, 2048, 2047);
    first.data.fill(0);
    structuredClone(first.data.buffer, { transfer: [first.data.buffer] });
    expect(first.data.length).toBe(0);
    const second = await source.getDemTile(12, 2048, 2047);
    expect(second.data[0]).toBe(6000);
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
  });
});

describe("aborted requests in local mode", () => {
  test("an aborted aspect tile settles while the DEM tiles it shares are still loading", async () => {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    global.fetch = jest.fn(async (url: string) => {
      await released;
      return new Response(new Blob([url]), { status: 200 });
    }) as any;
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    const url = (x: number) =>
      tileUrl(source.aspectProtocolUrl(), 14, x, 2047 * 4);
    // neighboring z14 tiles inside the same z12 DEM tile use the same DEM tiles
    const kept = source.aspectProtocolV4(
      { url: url(2048 * 4 + 1), type: "arrayBuffer" },
      new AbortController(),
    );
    const abortController = new AbortController();
    const aborted = source.aspectProtocolV4(
      { url: url(2048 * 4 + 2), type: "arrayBuffer" },
      abortController,
    );
    aborted.catch(() => {});
    abortController.abort();
    expect(await isPending(aborted)).toBe(false);
    await expect(aborted).rejects.toThrow("aborted");
    expect(await isPending(kept)).toBe(true);
    release();
    expect((await kept).data).toBeInstanceOf(ArrayBuffer);
  });

  test("an aborted shared DEM tile settles while the DEM tile it shares is still loading", async () => {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    global.fetch = jest.fn(async (url: string) => {
      await released;
      return new Response(new Blob([url]), { status: 200 });
    }) as any;
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    const kept = source.getAspectTile(12, 2048, 2047);
    const abortController = new AbortController();
    const aborted = source.sharedDemProtocolV4(
      {
        url: tileUrl(source.sharedDemProtocolUrl, 12, 2048, 2047),
        type: "arrayBuffer",
      },
      abortController,
    );
    aborted.catch(() => {});
    abortController.abort();
    expect(await isPending(aborted)).toBe(false);
    await expect(aborted).rejects.toThrow("aborted");
    release();
    expect((await kept).width).toBe(W);
  });
});

describe("worker timeouts", () => {
  beforeEach(() =>
    jest.useFakeTimers({
      doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
    }),
  );
  afterEach(() => jest.useRealTimers());

  /**
   * A fetch that answers after `delayMs`, or 404 for urls that `notFound` matches. Its responses read their body
   * without timers, which would not run while the test advances the fake clock.
   */
  function slowFetch(delayMs: number, notFound: (url: string) => boolean) {
    global.fetch = jest.fn(
      (url: string) =>
        new Promise((resolve) =>
          setTimeout(() => {
            const status = notFound(url) ? 404 : 200;
            resolve({
              ok: status === 200,
              status,
              headers: new Headers(),
              blob: async () => new Blob([url]),
            });
          }, delayMs),
        ),
    ) as any;
  }

  test("a request may take as long as the fetch timeout allows", async () => {
    slowFetch(25_000, () => false);
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      timeoutMs: 60_000,
      worker: true,
      actor: fakeWorkerPair(),
    });
    const tile = source.getAspectTile(12, 2048, 2047).catch((e) => e);
    await jest.advanceTimersByTimeAsync(25_000);
    expect((await tile).width).toBe(W);
  });

  test("a DEM tile from a maplibre protocol may take as long as the fetch timeout allows", async () => {
    mockFetch();
    const maplibre = fakeMaplibre();
    maplibre.addProtocol(
      "slow-protocol",
      (request: { url: string }) =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({ data: new TextEncoder().encode(request.url).buffer }),
            25_000,
          ),
        ),
    );
    const source = new AspectSource({
      url: "slow-protocol://{z}/{x}/{y}",
      maxzoom: 12,
      timeoutMs: 60_000,
      worker: true,
      actor: fakeWorkerPair(),
    });
    source.setupMaplibre(maplibre);
    const tile = source.getAspectTile(12, 2048, 2047).catch((e) => e);
    await jest.advanceTimersByTimeAsync(25_000);
    expect((await tile).width).toBe(W);
  });

  test("a sparse tile may need several rounds of fetches", async () => {
    // each round of fetches takes 8s, and a z14 tile falls back through z13 to z12
    slowFetch(8_000, (url) => /\/1[34]\//.test(url));
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 14,
      sparse: true,
      worker: true,
      actor: fakeWorkerPair(),
    });
    const tile = source.getAspectTile(14, 2048 * 4, 2047 * 4).catch((e) => e);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(await tile).toMatchObject({ width: W });
  });
});

describe("remove()", () => {
  test("releases the worker's manager, the protocols and the protocol id", async () => {
    mockFetch();
    const actor = fakeWorkerPair();
    const maplibre = fakeMaplibre();
    const otherMaplibre = fakeMaplibre();
    const source = new AspectSource({
      id: "remove-test",
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: true,
      actor,
    });
    source.setupMaplibre(maplibre);
    source.setupMaplibre(otherMaplibre);
    await getPng(source, 12, 2048, 2047);
    expect(Object.keys(actor.remote.managers)).toHaveLength(1);

    source.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(Object.keys(actor.remote.managers)).toHaveLength(0);
    for (const m of [maplibre, otherMaplibre]) {
      expect(m.removeProtocol).toHaveBeenCalledWith("remove-test-shared");
      expect(m.removeProtocol).toHaveBeenCalledWith("remove-test-raster");
      expect(m.config.REGISTERED_PROTOCOLS).toEqual({});
    }
    expect(getProtocolHandler("remove-test-shared://1/2/3")).toBeUndefined();
    expect(getProtocolHandler("remove-test-raster://1/2/3")).toBeUndefined();

    // removing twice does nothing
    source.remove();
    expect(maplibre.removeProtocol).toHaveBeenCalledTimes(2);

    // the protocol id can be used again
    const next = new AspectSource({
      id: "remove-test",
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    expect(next.sharedDemProtocolId).toBe("remove-test-shared");

    // the removed source cannot be set up again, where it would take over the protocols of the new one
    const nextMaplibre = fakeMaplibre();
    expect(() => source.setupMaplibre(nextMaplibre)).toThrow(/removed/);
    expect(nextMaplibre.config.REGISTERED_PROTOCOLS).toEqual({});
    next.setupMaplibre(nextMaplibre);
    expect(nextMaplibre.config.REGISTERED_PROTOCOLS["remove-test-raster"]).toBe(
      next.aspectProtocol,
    );
  });

  test("clears the caches of a local manager", async () => {
    mockFetch();
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    await getPng(source, 12, 2048, 2047);
    const manager = source.manager as LocalDemManager;
    expect(manager.parsedCache.size()).toBe(9);
    expect(manager.tileCache.size()).toBe(9);
    source.remove();
    expect(manager.parsedCache.size()).toBe(0);
    expect(manager.tileCache.size()).toBe(0);
  });

  test("works with a maplibre that cannot remove protocols", () => {
    const source = new AspectSource({
      url: "https://example.com/{z}/{x}/{y}.png",
      maxzoom: 12,
      worker: false,
    });
    source.setupMaplibre({ addProtocol: () => {} });
    expect(() => source.remove()).not.toThrow();
  });
});

test("setupMaplibre type checks with maplibre-gl v3, whose protocol handlers take a callback", () => {
  type V3Handler = (
    requestParameters: { url: string },
    callback: (error?: Error | null, data?: any) => void,
  ) => { cancel: () => void };
  const REGISTERED_PROTOCOLS: { [id: string]: V3Handler } = {};
  const maplibregl3 = {
    config: { REGISTERED_PROTOCOLS },
    addProtocol(id: string, handler: V3Handler) {
      REGISTERED_PROTOCOLS[id] = handler;
    },
    removeProtocol(id: string) {
      delete REGISTERED_PROTOCOLS[id];
    },
  };
  const source = new AspectSource({
    url: "https://example.com/{z}/{x}/{y}.png",
    maxzoom: 12,
    worker: false,
  });
  source.setupMaplibre(maplibregl3);
  expect(REGISTERED_PROTOCOLS[source.aspectProtocolId]).toBe(
    source.aspectProtocol,
  );
  source.remove();
  expect(REGISTERED_PROTOCOLS).toEqual({});
});

describe("where a web worker cannot be used", () => {
  const g = globalThis as any;
  const url = "https://example.com/{z}/{x}/{y}.png";
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    delete g.Worker;
  });

  /** A copy of the module that creates the shared web worker, so each test starts without one. */
  async function freshModules(workerUrl: string) {
    let modules!: {
      AspectSource: typeof AspectSource;
      RemoteDemManager: typeof RemoteDemManager;
    };
    await jest.isolateModulesAsync(async () => {
      (await import("./config")).default.workerUrl = workerUrl;
      modules = {
        AspectSource: (await import("./aspect-source")).AspectSource,
        RemoteDemManager: (await import("./remote-dem-manager")).default,
      };
    });
    return modules;
  }

  /**
   * Stands in for `Worker`. A worker that `runs` handles messages with a `WorkerDispatch` in this thread, otherwise
   * it never answers, like one a Content-Security-Policy blocked.
   */
  function installWorker(runs: boolean) {
    const workers: FakeWorker[] = [];
    class FakeWorker {
      onmessage: ((event: { data: any }) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      onmessageerror: ((event: Event) => void) | null = null;
      posted: any[] = [];
      terminate = jest.fn();
      deliver?: (data: any) => void;
      constructor(public url: string) {
        workers.push(this);
        if (runs) {
          const scope = {
            postMessage: (data: any) => this.onmessage?.({ data }),
          } as any as Worker;
          const dispatch = new WorkerDispatch();
          dispatch.mainThread = new Actor<MainThreadDispatch>(scope, dispatch);
          this.deliver = (data) => scope.onmessage?.({ data } as any);
        }
      }
      postMessage(data: any) {
        this.posted.push(data);
        this.deliver?.(data);
      }
    }
    g.Worker = jest.fn((url: string) => new FakeWorker(url));
    return workers;
  }

  test("constructing an AspectSource does not throw outside of a browser, and renders on the main thread", async () => {
    const fetch = mockFetch();
    expect(typeof Worker).toBe("undefined");
    const { AspectSource } = await freshModules("");
    const source = new AspectSource({ url, maxzoom: 12 });
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  test("renders on the main thread without the worker url", async () => {
    mockFetch();
    installWorker(true);
    const { AspectSource } = await freshModules("");
    const source = new AspectSource({ url, maxzoom: 12 });
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(g.Worker).not.toHaveBeenCalled();
  });

  test("renders on the main thread when creating the worker throws", async () => {
    mockFetch();
    g.Worker = jest.fn(() => {
      throw new Error("SecurityError: blocked by worker-src");
    });
    const { AspectSource } = await freshModules("blob:worker");
    const source = new AspectSource({ url, maxzoom: 12 });
    expect(g.Worker).not.toHaveBeenCalled();
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(g.Worker).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/worker: false/));
  });

  test("uses the worker when it runs", async () => {
    mockFetch();
    const workers = installWorker(true);
    const { AspectSource } = await freshModules("blob:worker");
    const source = new AspectSource({ url, maxzoom: 12 });
    expect(workers).toHaveLength(0);
    const { pixels } = await getPng(source, 12, 2048, 2047);
    expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
    expect(workers).toHaveLength(1);
    expect(workers[0].url).toBe("blob:worker");
    expect(workers[0].posted.map((m) => m.name)).toContain("fetchAspectTile");
    // an error the worker reports once it is running does not stop it from being used
    workers[0].onerror?.(new Event("error"));
    await getPng(source, 12, 2048, 2048);
    expect(
      workers[0].posted.filter((m) => m.name === "fetchAspectTile"),
    ).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
  });

  test("renders on the main thread right away when the worker fails to start", async () => {
    const fetch = mockFetch();
    const workers = installWorker(false);
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { AspectSource, RemoteDemManager } =
        await freshModules("blob:worker");
      const source = new AspectSource({ url, maxzoom: 12 });
      expect(source.manager).toBeInstanceOf(RemoteDemManager);
      const tile = getPng(source, 12, 2048, 2047);
      expect(workers).toHaveLength(1);
      expect(await isPending(tile)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();

      // like a worker that a Content-Security-Policy blocked
      workers[0].onerror?.(new Event("error"));
      const { pixels } = await tile;
      expect(pixels.every((p) => p.join() === EAST.join())).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(9);
      await expect(source.manager.loaded).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/worker-src.*blob:.*worker: false/),
      );
      expect(workers[0].terminate).toHaveBeenCalled();

      // later requests do not go to the worker, and other sources do not try another one
      const posted = workers[0].posted.length;
      await getPng(source, 12, 2048, 2048);
      const other = new AspectSource({ url, maxzoom: 12 });
      await getPng(other, 12, 2048, 2047);
      expect(workers[0].posted).toHaveLength(posted);
      expect(workers).toHaveLength(1);

      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("the bundle prelude", () => {
  const prelude = fs.readFileSync(
    path.join(__dirname, "../build/bundle_prelude.js"),
    "utf8",
  );
  /** Runs the prelude like the bundle does, with the globals it uses replaced, and returns the module it builds. */
  function load(window: any, blob: any = Blob) {
    const run = new Function(
      "window",
      "Blob",
      `${prelude}
      define(null, function () {});
      define(null, function () {});
      define(null, function () { return {}; });
      return mlaspect;`,
    );
    return run(window, blob);
  }

  test("does not throw where URL.createObjectURL is missing, like in jsdom", () => {
    expect(load({ URL: {} }).workerUrl).toBeUndefined();
    expect(load({}).workerUrl).toBeUndefined();
    expect(
      load({ URL: { createObjectURL: () => "blob:x" } }, null).workerUrl,
    ).toBeUndefined();
    expect(
      load({
        URL: {
          createObjectURL: () => {
            throw new Error("not allowed");
          },
        },
      }).workerUrl,
    ).toBeUndefined();
  });

  test("creates the worker url in a browser", () => {
    const createObjectURL = jest.fn(() => "blob:worker");
    expect(load({ URL: { createObjectURL } }).workerUrl).toBe("blob:worker");
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  });
});
