import type { FetchResponse, GetTileFunction } from "./types";
import { httpError, isNotFound } from "./utils";

/** Request parameters maplibre passes to a protocol handler. */
export type ProtocolRequestParameters = {
  url: string;
  headers?: any;
  method?: "GET" | "POST" | "PUT";
  body?: string;
  type?: "string" | "json" | "arrayBuffer" | "image";
  credentials?: "same-origin" | "include";
  collectResourceTiming?: boolean;
};

/**
 * A handler registered with maplibre's `addProtocol`: maplibre-gl v4+ handlers, and maplibre-contour's handlers
 * which accept both the v3 and v4 calling conventions, resolve a promise when called with an `AbortController`.
 */
export type ProtocolHandler = (
  requestParameters: ProtocolRequestParameters,
  abortController: AbortController,
) => any;

/**
 * The parts of the maplibre global that are used to find protocol handlers other plugins registered. Handlers are
 * typed loosely so that maplibre-gl v3, whose handlers take a callback instead of an `AbortController`, fits too:
 * `fetchProtocolTile` checks at runtime that a handler returns a promise.
 */
export interface MaplibreProtocols {
  config?: {
    REGISTERED_PROTOCOLS?: { [scheme: string]: (...args: any[]) => any };
  };
}

const ownProtocols: { [scheme: string]: ProtocolHandler } = {};
const maplibres: MaplibreProtocols[] = [];

/** Remembers a maplibre global so DEM urls can use protocols registered with it, like maplibre-contour's. */
export function registerMaplibre(maplibre: MaplibreProtocols) {
  if (maplibres.indexOf(maplibre) < 0) {
    maplibres.push(maplibre);
  }
}

/** Registers a protocol handler so other DEM sources can use it even when maplibre does not expose its own. */
export function registerProtocol(scheme: string, handler: ProtocolHandler) {
  ownProtocols[scheme] = handler;
}

/** Removes a protocol handler added with `registerProtocol`, unless another one replaced it since. */
export function unregisterProtocol(scheme: string, handler: ProtocolHandler) {
  if (ownProtocols[scheme] === handler) {
    delete ownProtocols[scheme];
  }
}

const FETCHABLE_SCHEMES = /^(https?|file)$/i;

/**
 * The scheme of a url like `scheme://...`, or `undefined` if it does not have one.
 *
 * Like maplibre, which takes everything before the first `://` as the name of a protocol, this accepts names that
 * are not valid URL schemes, like `my_dem-shared` or `3dep-shared` that maplibre-contour builds from the `id` of a
 * `DemSource`. Text before `://` that has a `/`, `?`, `#` or `:` in it is part of a relative url or of another kind
 * of url, like `blob:`, instead.
 */
export function urlScheme(url: string): string | undefined {
  const end = url.indexOf("://");
  if (end <= 0) return undefined;
  const scheme = url.slice(0, end);
  return /[/?#:]/.test(scheme) ? undefined : scheme;
}

/**
 * Whether a url uses a custom protocol like `dem-shared://` or `pmtiles://` that must be handled by a maplibre
 * protocol handler on the main thread instead of `fetch`.
 */
export function isCustomProtocol(url: string): boolean {
  const scheme = urlScheme(url);
  return scheme !== undefined && !FETCHABLE_SCHEMES.test(scheme);
}

/** The protocol handler for a custom protocol url, preferring the handlers maplibre knows about. */
export function getProtocolHandler(url: string): ProtocolHandler | undefined {
  const scheme = urlScheme(url);
  if (!scheme) return undefined;
  for (let i = maplibres.length - 1; i >= 0; i--) {
    const handler = maplibres[i].config?.REGISTERED_PROTOCOLS?.[scheme];
    if (handler) return handler as ProtocolHandler;
  }
  return ownProtocols[scheme];
}

function headerValue(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) return value.toUTCString();
  return String(value);
}

/** Fetches a DEM tile over http(s). */
export const fetchHttpTile: GetTileFunction = async (
  url: string,
  abortController: AbortController,
) => {
  const options: RequestInit = {
    signal: abortController.signal,
  };
  const response = await fetch(url, options);
  if (!response.ok) {
    throw httpError(
      `Bad response: ${response.status} for ${url}`,
      response.status,
    );
  }
  return {
    data: await response.blob(),
    expires: response.headers.get("expires") || undefined,
    cacheControl: response.headers.get("cache-control") || undefined,
  };
};

/**
 * Gets a DEM tile from the maplibre protocol handler registered for its url, like maplibre-contour's
 * `sharedDemProtocolUrl` or `pmtiles://`. Must run on the main thread, where maplibre protocols are registered.
 *
 * A handler that resolves with no data, which is how protocols like pmtiles answer for a tile the archive does
 * not have, is treated like a 404 response so `sparse` sources fall back to lower zooms.
 */
export const fetchProtocolTile: GetTileFunction = async (
  url: string,
  abortController: AbortController,
): Promise<FetchResponse> => {
  const handler = getProtocolHandler(url);
  if (!handler) {
    throw new Error(
      `No maplibre protocol is registered for ${url}: register it (for example with maplibre-contour's ` +
        "demSource.setupMaplibre(maplibregl)) and call aspectSource.setupMaplibre(maplibregl) before the map loads tiles",
    );
  }
  const pending = handler({ url, type: "arrayBuffer" }, abortController);
  if (!pending || typeof pending.then !== "function") {
    throw new Error(
      `The protocol handler for ${url} did not return a promise, maplibre-aspect requires maplibre-gl v4+ style protocol handlers`,
    );
  }
  let response: any;
  try {
    response = await pending;
  } catch (error) {
    // maplibre treats a 404 as a missing tile instead of an error, but a 404 from another plugin's protocol, like
    // maplibre-contour's in worker mode, may have lost its status on the way
    if (isNotFound(error) && (error as { status?: number }).status !== 404) {
      throw httpError(
        String((error as Error).message).replace(/^(Error: )+/, ""),
        404,
      );
    }
    throw error;
  }
  const data = response?.data;
  const size =
    data instanceof Blob ? data.size : (data?.byteLength as number | undefined);
  if (!data || size === 0) {
    throw httpError(`Bad response: 404 for ${url} (no data)`, 404);
  }
  if (!(data instanceof Blob) && typeof size !== "number") {
    throw new Error(
      `The protocol handler for ${url} returned ${Object.prototype.toString.call(data)} instead of the bytes of an image`,
    );
  }
  return {
    data: data instanceof Blob ? data : new Blob([data]),
    expires: headerValue(response.expires),
    cacheControl: headerValue(response.cacheControl),
  };
};

/** Gets a DEM tile with `fetch`, or from the maplibre protocol registered for a custom protocol url. */
export const defaultGetTile: GetTileFunction = (url, abortController) =>
  isCustomProtocol(url)
    ? fetchProtocolTile(url, abortController)
    : fetchHttpTile(url, abortController);

/**
 * Makes a relative tile url template absolute against the page's url, since a web worker created from a blob url
 * cannot resolve relative urls. Leaves `{z}`, `{x}` and `{y}` placeholders intact.
 */
export function absoluteUrlTemplate(url: string): string {
  if (
    urlScheme(url) !== undefined ||
    /^[a-z][a-z0-9+.-]*:/i.test(url) ||
    typeof location === "undefined" ||
    !location.href
  ) {
    return url;
  }
  const base =
    (typeof document !== "undefined" && document.baseURI) || location.href;
  const placeholder = url.indexOf("{");
  const prefix = placeholder < 0 ? url : url.slice(0, placeholder);
  const rest = placeholder < 0 ? "" : url.slice(placeholder);
  try {
    return new URL(prefix || "./", base).href + rest;
  } catch (_) {
    return url;
  }
}
