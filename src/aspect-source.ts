import { LocalDemManager } from "./local-dem-manager";
import RemoteDemManager from "./remote-dem-manager";
import { decodeOptions, encodeOptions, normalizeOptions } from "./options";
import {
  absoluteUrlTemplate,
  registerMaplibre,
  registerProtocol,
  unregisterProtocol,
  urlScheme,
  type MaplibreProtocols,
  type ProtocolRequestParameters,
} from "./protocols";
import {
  abortable,
  closeBitmap,
  copyDemTile,
  isAborted,
  parseUrl,
} from "./utils";
import type Actor from "./actor";
import type WorkerDispatch from "./worker-dispatch";
import type {
  AspectPixels,
  AspectTileFormat,
  AspectTileOptions,
  DemManager,
  DemTile,
  Encoding,
  Timing,
} from "./types";
import { Timer } from "./performance";

if (typeof Blob !== "undefined" && !Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const fileReader = new FileReader();
      fileReader.onload = (event) =>
        resolve(event.target?.result as ArrayBuffer);
      fileReader.onerror = reject;
      fileReader.readAsArrayBuffer(this);
    });
  };
}

// for maplibre interop
type ExpiryData = {
  cacheControl?: string | null;
  expires?: Date | string | null;
};
type GetResourceResponse<T> = ExpiryData & {
  data: T;
};
type AddProtocolAction = (
  requestParameters: ProtocolRequestParameters,
  abortController: AbortController,
) => Promise<GetResourceResponse<ArrayBuffer | ImageBitmap>>;
type ImageFormatProtocol = (
  requestParameters: ProtocolRequestParameters,
  abortController: AbortController,
  format: AspectTileFormat,
) => Promise<GetResourceResponse<ArrayBuffer | ImageBitmap>>;

// for legacy maplibre-3 interop
type ResponseCallbackV3 = (
  error?: Error | undefined,
  data?: any | undefined,
  cacheControl?: string | undefined,
  expires?: string | undefined,
) => void;
type V3OrV4Protocol = <
  T extends AbortController | ResponseCallbackV3,
  R = T extends AbortController
    ? Promise<GetResourceResponse<ArrayBuffer | ImageBitmap>>
    : { cancel: () => void },
>(
  requestParameters: ProtocolRequestParameters,
  arg2: T,
) => R;

/**
 * Adapts a protocol handler to both the maplibre-gl v4+ (promise) and v3 (callback) conventions. maplibre-gl v4+
 * accepts a decoded `ImageBitmap` for image requests, but v3 needs the bytes of an encoded image.
 */
const v3compat =
  (handler: ImageFormatProtocol): V3OrV4Protocol =>
  (requestParameters, arg2) => {
    if (arg2 instanceof AbortController) {
      return handler(
        requestParameters,
        arg2,
        requestParameters.type === "arrayBuffer" ? "png" : "bitmap",
      ) as any;
    } else {
      const abortController = new AbortController();
      handler(requestParameters, abortController, "png")
        .then(
          (result) =>
            arg2(
              undefined,
              result.data,
              result.cacheControl as any,
              result.expires as any,
            ),
          (err) => arg2(err),
        )
        .catch((err) => arg2(err));
      return { cancel: () => abortController.abort() };
    }
  };

/**
 * The parts of the maplibre global (or module) that `setupMaplibre` uses. Typed loosely enough for maplibre-gl v3's
 * default export, the v4 and v5 globals, and a v6 namespace import.
 */
export type MaplibreGlobal = MaplibreProtocols & {
  addProtocol: (id: string, protocol: V3OrV4Protocol) => void;
  removeProtocol?: (id: string) => void;
};

const used = new Set<string>();

/**
 * A remote source of DEM tiles that renders slope aspect raster tiles and can be connected to maplibre.
 */
export class AspectSource {
  sharedDemProtocolId: string;
  aspectProtocolId: string;
  aspectProtocolUrlBase: string;
  manager: DemManager;
  sharedDemProtocolUrl: string;
  timingCallbacks: Array<(timing: Timing) => void> = [];
  /** Prefix of the protocol ids, which no other `AspectSource` uses until this one is removed */
  private protocolPrefix: string;
  /** Every maplibre passed to `setupMaplibre`, to remove the protocols from */
  private maplibres: MaplibreGlobal[] = [];
  private removed = false;

  constructor({
    url,
    cacheSize = 100,
    id = "aspect",
    encoding = "terrarium",
    maxzoom = 12,
    minzoom = 0,
    sparse = false,
    worker = true,
    timeoutMs = 10_000,
    actor,
  }: {
    /**
     * DEM tile url using `{z}` `{x}` and `{y}` placeholders. It can also use a protocol registered with maplibre,
     * like the `sharedDemProtocolUrl` of a maplibre-contour `DemSource` to share its cached DEM tiles, or
     * `pmtiles://`.
     */
    url: string;
    /** Number of most-recently-used tiles to cache */
    cacheSize?: number;
    /** Prefix for the maplibre protocols */
    id?: string;
    encoding?: Encoding;
    /** Maximum zoom of tiles contained in the source */
    maxzoom?: number;
    /** Minimum zoom of tiles contained in the source, the lowest zoom `sparse` falls back to */
    minzoom?: number;
    /**
     * Whether the source is a sparse tileset that leaves out its higher zooms where it has no data for them. When
     * enabled, an aspect tile whose DEM tile the source answers with a 404 is built from the closest lower zoom that
     * has it, down to `minzoom`. A missing neighbor tile is filled in the same way, and only left out when no zoom
     * down to `minzoom` has it.
     */
    sparse?: boolean;
    timeoutMs?: number;
    /**
     * Handle requests in a shared web worker to reduce UI-thread jank. Where a web worker cannot be used, like
     * outside of a browser or on a page whose Content-Security-Policy does not allow `blob:` workers, requests are
     * handled on the main thread instead.
     */
    worker?: boolean;
    actor?: Actor<WorkerDispatch>;
  }) {
    // skip the prefixes other sources use, and any whose protocols would replace the one the DEM tiles come from,
    // like maplibre-contour's `dem-shared` when both sources have the id "dem", which would then wait on itself
    const demScheme = urlScheme(url);
    const taken = (prefix: string) =>
      used.has(prefix) ||
      demScheme === `${prefix}-shared` ||
      demScheme === `${prefix}-raster`;
    let protocolPrefix = id;
    let i = 1;
    while (taken(protocolPrefix)) {
      protocolPrefix = id + i++;
    }
    used.add(protocolPrefix);
    this.protocolPrefix = protocolPrefix;
    this.sharedDemProtocolId = `${protocolPrefix}-shared`;
    this.aspectProtocolId = `${protocolPrefix}-raster`;
    this.sharedDemProtocolUrl = `${this.sharedDemProtocolId}://{z}/{x}/{y}`;
    this.aspectProtocolUrlBase = `${this.aspectProtocolId}://{z}/{x}/{y}`;
    const ManagerClass = worker ? RemoteDemManager : LocalDemManager;
    this.manager = new ManagerClass({
      demUrlPattern: absoluteUrlTemplate(url),
      cacheSize,
      encoding,
      maxzoom,
      minzoom,
      sparse,
      timeoutMs,
      actor,
    });
  }

  /** Registers a callback to be invoked with a performance report after each tile is requested. */
  onTiming = (callback: (timing: Timing) => void) => {
    this.timingCallbacks.push(callback);
  };

  /**
   * Fetches and decodes a DEM tile, sharing the cache with the aspect tiles. Resolves with a copy, which the caller
   * may change or transfer.
   */
  getDemTile(
    z: number,
    x: number,
    y: number,
    abortController?: AbortController,
  ): Promise<DemTile> {
    const tile = this.manager.fetchAndParseTile(
      z,
      x,
      y,
      abortController || new AbortController(),
    );
    // a LocalDemManager returns the tile in its cache, while other managers already return a copy
    return this.manager instanceof LocalDemManager
      ? tile.then(copyDemTile)
      : tile;
  }

  /**
   * Renders the RGBA pixels of an aspect tile, for use outside of maplibre. Rejects, instead of throwing, if the
   * options are invalid.
   */
  async getAspectTile(
    z: number,
    x: number,
    y: number,
    options?: AspectTileOptions,
    abortController?: AbortController,
  ): Promise<AspectPixels> {
    return this.manager.fetchAspectPixels(
      z,
      x,
      y,
      normalizeOptions(options),
      abortController || new AbortController(),
    );
  }

  /**
   * Adds aspect and shared DEM protocol handlers to maplibre.
   *
   * Throws if this source was removed, or if maplibre already has a protocol with one of this source's protocol
   * ids that something else registered, like a maplibre-contour `DemSource` created with the same `id`, instead of
   * replacing it.
   *
   * @param maplibre maplibre global object
   */
  setupMaplibre = (maplibre: MaplibreGlobal) => {
    if (this.removed) {
      throw new Error(
        "maplibre-aspect: this AspectSource was removed, create a new one instead of setting it up again",
      );
    }
    if (this.maplibres.indexOf(maplibre) < 0) {
      const registered = maplibre.config?.REGISTERED_PROTOCOLS;
      for (const protocolId of [
        this.sharedDemProtocolId,
        this.aspectProtocolId,
      ]) {
        if (registered?.[protocolId]) {
          throw new Error(
            `maplibre-aspect: maplibre already has a "${protocolId}" protocol, which something else registered, ` +
              `like a maplibre-contour DemSource with the same id. Create the AspectSource with a different id.`,
          );
        }
      }
    }
    registerMaplibre(maplibre);
    registerProtocol(this.sharedDemProtocolId, this.sharedDemProtocol);
    registerProtocol(this.aspectProtocolId, this.aspectProtocol);
    maplibre.addProtocol(this.sharedDemProtocolId, this.sharedDemProtocol);
    maplibre.addProtocol(this.aspectProtocolId, this.aspectProtocol);
    if (this.maplibres.indexOf(maplibre) < 0) {
      this.maplibres.push(maplibre);
    }
  };

  /**
   * Releases everything this source holds: the DEM tiles it cached, in the web worker or on the main thread, its
   * protocols, which are removed from every maplibre passed to `setupMaplibre`, and its protocol id prefix, which a
   * new `AspectSource` may then use. Remove the map sources that use its protocols first.
   */
  remove = () => {
    if (this.removed) return;
    this.removed = true;
    this.manager.dispose();
    for (const maplibre of this.maplibres) {
      maplibre.removeProtocol?.(this.sharedDemProtocolId);
      maplibre.removeProtocol?.(this.aspectProtocolId);
    }
    this.maplibres = [];
    unregisterProtocol(this.sharedDemProtocolId, this.sharedDemProtocol);
    unregisterProtocol(this.aspectProtocolId, this.aspectProtocol);
    used.delete(this.protocolPrefix);
  };

  private reportTiming(timing: Timing) {
    this.timingCallbacks.forEach((cb) => cb(timing));
  }

  /**
   * Callback to be used with maplibre addProtocol to re-use cached DEM tiles across sources. For a `sparse` source,
   * tiles the tileset does not have are built from the closest lower zoom that it has.
   */
  sharedDemProtocolV4: AddProtocolAction = async (
    request: ProtocolRequestParameters,
    abortController: AbortController,
  ) => {
    const [z, x, y] = parseUrl(request.url);
    const timer = new Timer("main");
    let timing: Timing | undefined;
    try {
      if (isAborted(abortController)) throw new Error("aborted");
      // settle as soon as maplibre aborts, even if other requests still wait for the same DEM tile
      const data = await abortable(
        this.manager.fetchSharedDemTile(z, x, y, abortController, timer),
        abortController,
      );
      timing = timer.finish(request.url);
      const arrayBuffer: ArrayBuffer = await data.data.arrayBuffer();
      return {
        data: arrayBuffer,
        cacheControl: data.cacheControl,
        expires: data.expires,
      };
    } catch (error) {
      timing = timer.error(request.url);
      throw error;
    } finally {
      if (timing) this.reportTiming(timing);
    }
  };

  private aspectProtocolWithFormat: ImageFormatProtocol = async (
    request: ProtocolRequestParameters,
    abortController: AbortController,
    format: AspectTileFormat,
  ) => {
    const timer = new Timer("main");
    let timing: Timing | undefined;
    try {
      if (isAborted(abortController)) throw new Error("aborted");
      const [z, x, y] = parseUrl(request.url);
      const options = decodeOptions(request.url);
      const rendering = this.manager.fetchAspectTile(
        z,
        x,
        y,
        options,
        format,
        abortController,
        timer,
      );
      // settle as soon as maplibre aborts, even if other tiles still wait for the same DEM tiles, so the aborted
      // tile does not hold up maplibre's queue of image requests
      const tile = await abortable(rendering, abortController).catch(
        (error) => {
          // maplibre stopped waiting for the tile, so nothing will use the bitmap it may still be rendered into
          rendering.then(
            (late) => closeBitmap(late.data),
            () => {},
          );
          throw error;
        },
      );
      timing = timer.finish(request.url);
      return { data: tile.data };
    } catch (error) {
      timing = timer.error(request.url);
      throw error;
    } finally {
      if (timing) this.reportTiming(timing);
    }
  };

  /**
   * Callback to be used with maplibre-gl v4+ addProtocol to render aspect raster tiles according to options
   * encoded in the tile URL pattern generated by `aspectProtocolUrl`. Resolves with an `ImageBitmap`, or the bytes
   * of a PNG image when the request asks for an `arrayBuffer`.
   */
  aspectProtocolV4: AddProtocolAction = (request, abortController) =>
    this.aspectProtocolWithFormat(
      request,
      abortController,
      request.type === "arrayBuffer" ? "png" : "bitmap",
    );

  aspectProtocol: V3OrV4Protocol = v3compat(this.aspectProtocolWithFormat);
  sharedDemProtocol: V3OrV4Protocol = v3compat((request, abortController) =>
    this.sharedDemProtocolV4(request, abortController),
  );

  /**
   * Returns a URL with the correct maplibre protocol prefix and all `options` encoded in request parameters, to use
   * as the tile URL of a `raster` source. Throws if the options are invalid.
   */
  aspectProtocolUrl = (options?: AspectTileOptions) =>
    `${this.aspectProtocolUrlBase}?${encodeOptions(normalizeOptions(options))}`;
}
