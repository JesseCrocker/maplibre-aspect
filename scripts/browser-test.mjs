// Loads the demo pages in headless Chrome against live Mapterhorn tiles, and checks that aspect tiles render
// through maplibre without errors, in the web worker and as ImageBitmaps.
//
// Usage: npm run build && npm run test-browser
// Set CHROME_PATH to use a specific Chrome or Chromium binary, and SCREENSHOTS=dir to save screenshots.

import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { PNG } from "pngjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const screenshotDir = process.env.SCREENSHOTS;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
};

function serve() {
  const server = createServer(async (req, res) => {
    const path = normalize(
      decodeURIComponent(new URL(req.url, "http://x").pathname),
    );
    const file = join(root, path === "/" ? "index.html" : path);
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] || "application/octet-stream",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => done(server)),
  );
}

/** Waits until the map is idle with all aspect tiles loaded, then gathers stats from the page. */
async function inspectMap(page) {
  await page.waitForFunction(
    () => window.map && window.map.loaded() && window.map.areTilesLoaded(),
    {
      timeout: 60_000,
      polling: 250,
    },
  );
  return page.evaluate(() => {
    // maplibre internals: v5.24+ keeps tiles in tileManagers[id]._inViewTiles, older versions in sourceCaches[id]._tiles
    const cache =
      window.map.style.tileManagers?.aspect ||
      window.map.style.sourceCaches?.aspect;
    const holder = cache && (cache._tiles || cache._inViewTiles);
    let tiles = [];
    if (holder instanceof Map) tiles = [...holder.values()];
    else if (holder && typeof holder.getAllTiles === "function")
      tiles = holder.getAllTiles();
    else if (holder && holder._tiles) tiles = Object.values(holder._tiles);
    else if (holder) tiles = Object.values(holder);
    return {
      zoom: window.map.getZoom(),
      aspectTiles: tiles.length,
      loadedAspectTiles: tiles.filter((t) => t.state === "loaded").length,
      erroredAspectTiles: tiles.filter((t) => t.state === "errored").length,
    };
  });
}

/** Counts distinct coarse hues in a screenshot to check that colored aspect tiles were drawn. */
function colorfulness(png) {
  const image = PNG.sync.read(png);
  const buckets = new Set();
  let colorful = 0;
  for (let i = 0; i < image.data.length; i += 4 * 7) {
    const [r, g, b] = [image.data[i], image.data[i + 1], image.data[i + 2]];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min > 40) {
      colorful++;
      let h;
      if (max === r) h = ((g - b) / (max - min)) % 6;
      else if (max === g) h = (b - r) / (max - min) + 2;
      else h = (r - g) / (max - min) + 4;
      buckets.add(Math.floor(((h * 60 + 360) % 360) / 30));
    }
  }
  return {
    colorfulFraction: colorful / (image.data.length / 4 / 7),
    hueBuckets: buckets.size,
  };
}

const PAGES = [
  {
    name: "standalone (maplibre-gl v5, worker)",
    path: "/index.html#13/45.9766/7.6586",
    // in the page: render one tile directly and get one through the protocol, the way maplibre does
    async extra(page) {
      return page.evaluate(async () => {
        // the z13 tile at the center of the map
        const { lng, lat } = window.map.getCenter();
        const n = 2 ** 13;
        const x = Math.floor(((lng + 180) / 360) * n);
        const rad = (lat * Math.PI) / 180;
        const y = Math.floor(
          ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n,
        );
        const url = window.aspectSource
          .aspectProtocolUrl()
          .replace("{z}/{x}/{y}", `13/${x}/${y}`);
        const response = await window.aspectSource.aspectProtocolV4(
          { url, type: "image" },
          new AbortController(),
        );
        const pixels = await window.aspectSource.getAspectTile(13, x, y);
        let opaque = 0;
        for (let i = 3; i < pixels.data.length; i += 4)
          if (pixels.data[i] > 0) opaque++;
        return {
          protocolReturnsImageBitmap: response.data instanceof ImageBitmap,
          bitmapSize: [response.data.width, response.data.height],
          pixelsSize: [pixels.width, pixels.height],
          opaqueFraction: opaque / (pixels.width * pixels.height),
        };
      });
    },
    async interact(page) {
      // switch color schemes, which calls setTiles with a new aspect url, and count the aspect tiles maplibre loads
      // or fails to load after that
      const before = await page.evaluate(() => {
        window.aspectTilesAfterChange = { loaded: 0, errored: 0 };
        window.map.on("sourcedata", (event) => {
          if (event.sourceId === "aspect" && event.tile)
            window.aspectTilesAfterChange.loaded++;
        });
        window.map.on("error", (event) => {
          // maplibre only logs errors to the console, where they fail the test, when nothing listens for them
          console.error(event.error);
          if (event.sourceId === "aspect")
            window.aspectTilesAfterChange.errored++;
        });
        return window.map.getSource("aspect").tiles[0];
      });
      await page.select("#scheme", "hueWheel");
      // wait until maplibre loaded or failed a tile with the new url, so that inspectMap does not see the old tiles
      await page.waitForFunction(
        (before) =>
          window.map.getSource("aspect").tiles[0] !== before &&
          window.aspectTilesAfterChange.loaded +
            window.aspectTilesAfterChange.errored >
            0,
        { timeout: 60_000, polling: 100 },
        before,
      );
      const result = await inspectMap(page);
      const screenshot = await page.screenshot({ type: "png" });
      const tileEvents = await page.evaluate(
        () => window.aspectTilesAfterChange,
      );
      return {
        ...result,
        ...colorfulness(screenshot),
        tileLoadsAfterChange: tileEvents.loaded,
        tileErrorsAfterChange: tileEvents.errored,
      };
    },
  },
  {
    name: "sparse fallback at z16 outside high-res coverage",
    path: "/index.html#16/27.98/86.92",
  },
  {
    name: "with maplibre-contour shared DEM protocol",
    path: "/contour.html#13.5/45.9766/7.6586",
  },
  { name: "maplibre-gl v6 (ESM)", path: "/maplibre-v6.html#12/45.9766/7.6586" },
];

async function main() {
  const executablePath = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!executablePath) throw new Error("Chrome not found, set CHROME_PATH");
  if (!existsSync(join(root, "dist/index.js")))
    throw new Error("Run npm run build first");
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });
  let failures = 0;
  try {
    for (const spec of PAGES) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1000, height: 700 });
      const problems = [];
      page.on("pageerror", (error) =>
        problems.push(`page error: ${error.message}`),
      );
      page.on("console", (message) => {
        if (
          message.type() === "error" &&
          !/404|Failed to load resource/.test(message.text())
        ) {
          problems.push(`console error: ${message.text()}`);
        }
      });
      page.on("requestfailed", (request) => {
        const reason = request.failure()?.errorText || "";
        if (!/ERR_ABORTED/.test(reason))
          problems.push(`request failed: ${request.url()} ${reason}`);
      });
      const result = { page: spec.name };
      try {
        await page.goto(origin + spec.path, {
          waitUntil: "load",
          timeout: 60_000,
        });
        Object.assign(result, await inspectMap(page));
        const screenshot = await page.screenshot({ type: "png" });
        Object.assign(result, colorfulness(screenshot));
        if (screenshotDir) {
          const file = join(
            screenshotDir,
            `${spec.name.replace(/[^a-z0-9]+/gi, "-")}.png`,
          );
          await writeFile(file, screenshot);
          result.screenshot = file;
        }
        if (spec.extra) result.extra = await spec.extra(page);
        if (spec.interact) result.afterInteraction = await spec.interact(page);
      } catch (error) {
        problems.push(`test error: ${error.stack || error}`);
      }
      if (!result.loadedAspectTiles) problems.push("no aspect tiles loaded");
      if (result.erroredAspectTiles)
        problems.push(`${result.erroredAspectTiles} aspect tiles errored`);
      if (!(result.hueBuckets >= 2))
        problems.push("screenshot does not show colored aspect tiles");
      if (result.extra && !result.extra.protocolReturnsImageBitmap)
        problems.push("protocol did not return an ImageBitmap");
      if (result.extra && !(result.extra.opaqueFraction > 0.5))
        problems.push("rendered tile is mostly transparent");
      if (spec.interact) {
        const after = result.afterInteraction;
        if (!after?.loadedAspectTiles)
          problems.push("no aspect tiles loaded after interaction");
        if (after?.erroredAspectTiles)
          problems.push(
            `${after.erroredAspectTiles} aspect tiles errored after interaction`,
          );
        if (after?.tileErrorsAfterChange) {
          problems.push(
            `${after.tileErrorsAfterChange} aspect tiles failed to load after interaction`,
          );
        }
        // the page's legend has every hue, so check how much of the map is colored instead
        if (after && !(after.colorfulFraction > 0.2)) {
          problems.push(
            "screenshot after interaction does not show colored aspect tiles",
          );
        }
      }
      result.problems = problems;
      console.log(JSON.stringify(result, null, 2));
      if (problems.length) failures++;
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  if (failures) {
    console.error(`${failures} page(s) failed`);
    process.exit(1);
  }
  console.log("All pages passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
