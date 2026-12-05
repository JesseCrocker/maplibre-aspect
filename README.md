# maplibre-aspect

maplibre-aspect is a plugin to render slope aspect (the compass direction a slope faces) in [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js). It generates `raster` tiles client-side from `raster-dem` elevation tiles, colored with either discrete aspect ranges or an interpolated color ramp.

It is based on [maplibre-contour](https://github.com/onthegomap/maplibre-contour): it fetches, caches and decodes DEM tiles the same way, does the work in a web worker, and can share DEM tiles with maplibre-contour through its `sharedDemProtocolUrl`. Used on its own, it vends the same kind of shared DEM protocol for hillshade and terrain sources.

[Live example](https://jessecrocker.github.io/maplibre-aspect/) ([code](./index.html)) | [With maplibre-contour](https://jessecrocker.github.io/maplibre-aspect/contour.html) ([code](./contour.html)) | [maplibre-gl v6](https://jessecrocker.github.io/maplibre-aspect/maplibre-v6.html) ([code](./maplibre-v6.html))

The examples use elevation tiles from [Mapterhorn](https://mapterhorn.com). To run them locally: `npm install && npm run build`, then serve the repository root with any static file server (for example `npx serve .`) and open `index.html`.

## Usage

Import the [maplibre-aspect](https://www.npmjs.com/package/maplibre-aspect) package with a script tag:

```html
<script src="https://unpkg.com/maplibre-aspect@0.1.0/dist/index.min.js"></script>
```

Or as an ES6 module: `npm add maplibre-aspect`

```js
import mlaspect from "maplibre-aspect";
```

or with CommonJS, `const mlaspect = require("maplibre-aspect");` (in TypeScript CommonJS files, `import mlaspect = require("maplibre-aspect")`).

Then create an `AspectSource` and register it with maplibre:

```js
const aspectSource = new mlaspect.AspectSource({
  url: "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp",
  encoding: "terrarium", // "mapbox" or "terrarium" default="terrarium"
  maxzoom: 17, // default=12
  minzoom: 0, // lowest zoom that sparse: true falls back to
  sparse: true, // set to true for a sparse tileset: a DEM tile (or a neighbor of one) the source answers with a 404 is replaced by the closest lower zoom that has it, down to minzoom
  worker: true, // render aspect tiles in a web worker to reduce jank, falls back to the main thread where workers can't be used
  cacheSize: 100, // number of most-recent DEM tiles to cache
  timeoutMs: 10_000, // timeout on each DEM tile fetch
  id: "aspect", // prefix for the maplibre protocols this source registers
});
aspectSource.setupMaplibre(maplibregl);
```

Then add a `raster` source that uses `aspectSource.aspectProtocolUrl(options)` as its tile URL, and a `raster` layer to show it:

```js
map.addSource("aspect", {
  type: "raster",
  tiles: [
    aspectSource.aspectProtocolUrl({
      colors: mlaspect.colorSchemes.eightDirections, // see "Colors" below
      flatColor: "transparent", // color of slopes gentler than minSlope
      minSlope: 1, // degrees, default=1
    }),
  ],
  tileSize: 512, // use the tile size of the DEM tiles
  maxzoom: 17,
  // credit the DEM provider: maplibre only shows the attribution of sources with visible layers
  attribution: "<a href='https://mapterhorn.com/attribution'>© Mapterhorn</a>",
});
map.addLayer({
  id: "aspect",
  type: "raster",
  source: "aspect",
  paint: { "raster-opacity": 0.6 },
});
```

Aspect tiles are rendered at the resolution of the DEM tiles, so set the `raster` source's `tileSize` to the size of the DEM tiles (512 for Mapterhorn, 256 for many others). Past the DEM's `maxzoom` the elevation gradient is interpolated, so tiles stay smooth when the map overzooms. DEM tiles of any size work, including sizes that are not a power of two like 514.

To change colors later, generate a new URL and call `map.getSource("aspect").setTiles([aspectSource.aspectProtocolUrl(newOptions)])`. `aspectProtocolUrl` checks the options and throws an error that says what is wrong with them, including keys a color scheme does not have, such as `ranges` on a ramp (whose key is `range`). Extra fields on the items in `ranges` and `stops`, such as labels, are allowed.

### Colors

Aspect is measured in compass degrees clockwise from north, of the direction a slope faces (downhill): 0 is a north-facing slope, 90 east-facing, 180 south-facing and 270 west-facing. Colors can be any CSS color string (`"#f80"`, `"#ff880080"`, `"rgb(255 136 0 / 50%)"`, `"hsl(30, 100%, 50%)"`, `"orange"`, `"transparent"`, ...) or an `[r, g, b]` / `[r, g, b, a]` array with `r`, `g`, `b` from 0 to 255 and `a` from 0 to 1.

There are two ways to specify colors.

**Discrete ranges**: each range of aspects is drawn with one color. `min` is inclusive and `max` exclusive, both from 0 to 360. When `max` is less than `min` the range wraps through north. Where ranges overlap the first one wins, and aspects in no range are transparent.

```js
aspectSource.aspectProtocolUrl({
  colors: {
    type: "discrete",
    ranges: [
      { min: 315, max: 45, color: "#2166ac" }, // north, wraps through 0
      { min: 45, max: 135, color: "#a6dba0" }, // east
      { min: 135, max: 225, color: "#b2182b" }, // south
      { min: 225, max: 315, color: "#fddbc7" }, // west
    ],
  },
});
```

**Color ramp**: colors are interpolated across a range of aspects. Either spread evenly spaced `colors` across a `range` (default `[0, 360]`):

```js
aspectSource.aspectProtocolUrl({
  colors: {
    type: "ramp",
    // repeat the first color at the end for a seamless wheel
    colors: ["red", "yellow", "lime", "cyan", "blue", "magenta", "red"],
    range: [0, 360],
  },
});
```

or place each color at an aspect with `stops`:

```js
aspectSource.aspectProtocolUrl({
  colors: {
    type: "ramp",
    stops: [
      [90, "#fee08b"], // east
      [180, "#d73027"], // south
      [270, "#fee08b"], // west
    ],
  },
});
```

A `range` whose start is greater than its end wraps through north (`[270, 90]` goes from west through north to east), and stops may go below 0 or above 360 to do the same (`[[270, "blue"], [450, "red"]]`), as long as they span at most 360 degrees. Ranges always go clockwise, so a backwards `range` must still go from one aspect to a different one: `[360, 0]` or `[370, 10]` is an error, because every color would land on one aspect; for the whole circle counter-clockwise, use `[0, 360]` and reverse `colors`. Aspects outside of a ramp that does not cover the whole circle take the color of the closest end of the ramp; to leave them out, add a `"transparent"` stop. Two stops at the same aspect make a hard edge. Colors are interpolated with premultiplied alpha like CSS gradients, so fading to `"transparent"` does not darken.

Ready-made schemes are in `mlaspect.colorSchemes`:

- `eightDirections` (default): 8 discrete compass directions, N red, NE orange, E yellow, SE green, S cyan, SW light blue, W blue, NW magenta.
- `fourDirections`: 4 discrete 90 degree sectors centered on N, E, S and W.
- `hueWheel`: a seamless hue ramp around the compass.

`mlaspect.normalizeColorScheme(scheme)` and `mlaspect.colorForAspect(normalizedScheme, degrees)` return the color for any aspect, for example to draw a legend. The color is an `[r, g, b, a]` array with every channel, including alpha, from 0 to 255, so as a CSS color it is `rgba(r, g, b, a / 255)`. That also means it is not a color you can pass back in as it is, since array colors have alpha from 0 to 1: use `[r, g, b, a / 255]`. The same goes for the colors in the results of `normalizeColorScheme` and `normalizeOptions`.

### Flat ground

Aspect is meaningless on flat ground and noisy on very gentle slopes, so pixels with a slope of less than `minSlope` degrees (default 1) are drawn with `flatColor` (default `"transparent"`). Slope is computed in real-world meters, accounting for the web mercator scale at each latitude. Set `minSlope: 0` to only treat perfectly flat ground as flat.

## Sharing DEM tiles

### With maplibre-contour

Pass the `sharedDemProtocolUrl` of a maplibre-contour `DemSource` as the url, so both plugins share the DEM tiles maplibre-contour fetched and cached. Call `setupMaplibre` on both before the map loads tiles, and use the same `encoding`, `maxzoom`, `minzoom` and `sparse` settings:

```js
const demSource = new mlcontour.DemSource({
  url: "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp",
  encoding: "terrarium",
  maxzoom: 17,
  sparse: true,
});
demSource.setupMaplibre(maplibregl);

const aspectSource = new mlaspect.AspectSource({
  url: demSource.sharedDemProtocolUrl,
  encoding: "terrarium",
  maxzoom: 17,
  sparse: true,
});
aspectSource.setupMaplibre(maplibregl);
```

This works with any protocol registered with maplibre's `addProtocol`, like [`pmtiles://`](https://github.com/protomaps/PMTiles) archives of DEM tiles. maplibre-aspect calls the protocol handler on the main thread, and a handler that resolves with no data counts as a missing tile for `sparse` sources. It needs maplibre-gl v4 or later, or protocol handlers that return a promise when called with an `AbortController` like maplibre-contour's.

### Without maplibre-contour

An `AspectSource` vends its own shared DEM protocol, like maplibre-contour does, so hillshade, terrain, or other plugins can reuse its cached DEM tiles:

```js
map.addSource("dem", {
  type: "raster-dem",
  encoding: "terrarium",
  tiles: [aspectSource.sharedDemProtocolUrl],
  maxzoom: 17,
  tileSize: 512,
});
```

For a `sparse` source, the shared DEM protocol also fills in the tiles the tileset does not have: it builds them from the closest lower zoom that it has, with bicubic interpolation, and encodes them with the source's `encoding`. Unknown elevations in those tiles are encoded as the encoding's lowest value, `(0, 0, 0)` (-32768 m for terrarium, -10000 m for mapbox), the usual nodata value, so they match the tileset's own tiles next to them. So a `raster-dem` source can set `maxzoom` to the highest zoom of the tileset without errors or seams in hillshading where the tileset stops at a lower zoom. (maplibre-contour's shared DEM protocol answers those tiles with a 404, so this only applies to the protocol an `AspectSource` vends.)

Its protocols are `<id>-shared://{z}/{x}/{y}` for DEM tiles and `<id>-raster://{z}/{x}/{y}?...` for aspect tiles, with `id` defaulting to `"aspect"`. A second `AspectSource` with the same `id` gets a numbered prefix, so they never collide, and the defaults never collide with maplibre-contour's `dem-shared` and `dem-contour` protocols. An `AspectSource` whose url uses the protocol it would register itself, like maplibre-contour's `dem-shared` when both sources have the id `dem`, gets a numbered prefix too. `setupMaplibre` throws instead of replacing a protocol that something else registered with maplibre under one of its names, like a maplibre-contour `DemSource` with the same `id` whose shared DEM protocol the `AspectSource` does not use, so give the two sources different ids. Like maplibre, maplibre-aspect takes everything before the first `://` of a url as its protocol, so ids like `my_dem` work. A 404 from another plugin's protocol reaches maplibre as a missing tile, even when it lost its HTTP status crossing a web worker.

## Removing a source

`aspectSource.remove()` releases the DEM tiles it cached, in the web worker or on the main thread, and removes its protocols from every maplibre passed to `setupMaplibre`, so its protocol id can be used again. Remove the map sources that use it first. Calling `setupMaplibre` on it afterwards throws, so create a new `AspectSource` instead. Prefer one `AspectSource` per DEM source, reused across maps, to recreating it.

## Content Security Policy and server-side rendering

The web worker is created from a `blob:` URL. If a Content Security Policy blocks it, maplibre-aspect logs a warning and renders on the main thread instead. To keep the worker, allow `blob:` in `worker-src` (or `script-src`); to skip it, pass `worker: false`. No worker is started until the first tile request, so creating an `AspectSource` during server-side rendering, or importing the package in Node or jsdom, is safe.

## Other APIs

- `aspectSource.getAspectTile(z, x, y, options?)` resolves with the RGBA pixels of an aspect tile, `{width, height, data: Uint8ClampedArray}`, for use outside of maplibre. It rejects, rather than throws, when the options are invalid.
- `aspectSource.getDemTile(z, x, y)` resolves with a decoded DEM tile, `{width, height, data: Float32Array}` of elevations in meters. It is a copy that you may change or transfer.
- `aspectSource.onTiming(callback)` reports how long each tile took and where the time went.
- `mlaspect.computeGradients`, `mlaspect.aspectDegrees`, `mlaspect.buildColorLut` and `mlaspect.renderAspect` are the building blocks of the rendering, and `mlaspect.HeightTile`, `mlaspect.LocalDemManager`, `mlaspect.decodeParsedImage` and `mlaspect.encodePng` are exposed for advanced use.

TypeScript types are exported from the package, including `AspectSource` (the instance type), `AspectTileOptions`, `AspectColorScheme`, `ColorInput`, `RGBA`, `NormalizedColorScheme`, `NormalizedAspectTileOptions`, `GradientGrid` and `RenderAspectParams`. The package ships one bundled declaration file for ES modules and one for CommonJS, which work with `bundler`, `node16`, `nodenext` and `node10` module resolution.

maplibre-gl v4 and later get aspect tiles as `ImageBitmap`s, with nothing to encode or decode. They are drawn premultiplied, like maplibre's default raster handling, so maplibre-gl v6's `RasterTileSource.setPremultiplyAlpha(false)` has no effect on aspect tiles. maplibre-gl v3 gets PNG images instead.

## Development

- `npm test` type checks, lints and checks the formatting, and runs the unit tests.
- `npm run build` builds `dist/`.
- `npm run test-build` (after `npm run build`) packs the package, checks it with [arethetypeswrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io), and installs the tarball in `test-project/` to type check, bundle and run it with several module resolutions.
- `npm run test-browser` (after `npm run build`) loads the demo pages in headless Chrome against live Mapterhorn tiles and checks that aspect tiles render. It needs a local Chrome or Chromium (set `CHROME_PATH`) and network access, so it is not run in CI.
- `npm run build-site` (after `npm run build`) copies the demo pages and the bundles they load into `_site/`. On every push to `main`, the [Pages workflow](./.github/workflows/pages.yml) runs `npm test`, builds the site the same way and, if the tests pass, deploys `_site/` to the [live examples](https://jessecrocker.github.io/maplibre-aspect/), so they run the code on `main`. Pull requests build the site without deploying it.

# How it works

[`AspectSource.setupMaplibre`](./src/aspect-source.ts) uses maplibre's [`addProtocol`](https://maplibre.org/maplibre-gl-js/docs/API/functions/addProtocol/) to register a callback that provides each raster tile of the aspect source. maplibre loads raster tiles on the main thread, so the callback runs there and passes the work to a web worker. Each time maplibre requests a tile:

- [`LocalDemManager`](./src/local-dem-manager.ts) fetches (and caches) the DEM tile and its 8 neighbors, so that aspect is continuous across tile boundaries. Past the DEM's `maxzoom`, or where a `sparse` tileset does not have the tile, it uses part of a lower zoom tile; a neighbor the tileset does not have at that zoom is resampled from a lower zoom too, so aspect stays continuous across the edge of the tileset's higher-zoom coverage.
  - When `AspectSource` is configured with `worker: true` it uses [`RemoteDemManager`](./src/remote-dem-manager.ts) to run `LocalDemManager` in a shared web worker, talking to it with the [`Actor`](./src/actor.ts) utility. DEM urls that use a maplibre protocol, like maplibre-contour's shared DEM protocol, are requested back on the main thread, where the protocol is registered.
- [`decode-image.ts`](./src/decode-image.ts) decodes the DEM image's RGB values to meters above sea level for each pixel.
- [`HeightTile`](./src/height-tile.ts) stitches the DEM tile and its neighbors into a "virtual tile" that can be read past its edges.
- [`aspect.ts`](./src/aspect.ts) computes the elevation gradient at each pixel with [Horn's method](https://pro.arcgis.com/en/pro-app/latest/tool-reference/3d-analyst/how-aspect-works.htm), interpolating the gradient (not the angle, which wraps around) when the output has more pixels than the DEM, turns it into a slope and an aspect, and colors each pixel from a lookup table built by [`color-scheme.ts`](./src/color-scheme.ts) with one entry per 0.1 degree.
- [`encode.ts`](./src/encode.ts) turns the pixels into an `ImageBitmap`, or a PNG with [`png.ts`](./src/png.ts), and maplibre draws it like any other raster tile.

The shared DEM protocol returns the cached bytes of each DEM tile. For a `sparse` source, a tile the tileset does not have is resampled from the closest lower zoom and encoded as a PNG with [`encode-dem.ts`](./src/encode-dem.ts).

# License

maplibre-aspect is licensed under the [BSD 3-Clause License](LICENSE). It includes code adapted from [maplibre-contour](https://github.com/onthegomap/maplibre-contour) (BSD 3-Clause license).
