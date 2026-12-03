import Actor from "./actor";
import CONFIG from "./config";
import type WorkerDispatch from "./worker-dispatch";
import decodeImage from "./decode-image";
import { LocalDemManager } from "./local-dem-manager";
import { fetchProtocolTile } from "./protocols";
import type { Timer } from "./performance";
import type {
  AspectPixels,
  AspectTile,
  AspectTileFormat,
  DemManager,
  DemManagerInitizlizationParameters,
  DemTile,
  Encoding,
  FetchResponse,
  NormalizedAspectTileOptions,
} from "./types";
import { copyDemTile, prepareDemTile } from "./utils";

let _actor: Actor<WorkerDispatch> | undefined;
/** Set when creating the web worker threw, so that it is not tried again. */
let workerUnavailable = false;
let id = 0;

/**
 * Time a request gets on top of waiting for DEM tiles, to decode and render them in a busy worker. The timeout of an
 * `Actor` request only guards against a worker that stopped answering, since every DEM fetch has its own timeout.
 */
const PROCESSING_TIMEOUT_MS = 20_000;

const WORKER_ADVICE =
  "so tiles are rendered on the main thread instead. If the page has a Content-Security-Policy, its worker-src " +
  "(or script-src) must allow blob: URLs, or create the AspectSource with worker: false.";

/**
 * Receives messages from the web worker in the main thread.
 */
export class MainThreadDispatch {
  /** Decodes a DEM image for a worker that does not support `OffscreenCanvas` */
  decodeImage = (
    blob: Blob,
    encoding: Encoding,
    abortController: AbortController,
  ) => prepareDemTile(decodeImage(blob, encoding, abortController), false);

  /**
   * Gets a DEM tile for a worker from a maplibre protocol handler, like maplibre-contour's shared DEM protocol,
   * which is only registered in the main thread.
   */
  fetchProtocolTile = (
    url: string,
    abortController: AbortController,
  ): Promise<FetchResponse> => fetchProtocolTile(url, abortController);
}

/**
 * The actor of the web worker shared by every `RemoteDemManager`, created the first time one needs it, or
 * `undefined` where a web worker cannot be used: outside of a browser (like server-side rendering), where the url
 * of the worker bundle is not set, or where creating the worker throws.
 *
 * A worker that a Content-Security-Policy blocks can also fail after it was created, which it reports with an
 * `error` event before it ever answers. The actor then fails every request right away, and the managers render
 * on the main thread instead.
 */
function defaultActor(): Actor<WorkerDispatch> | undefined {
  if (!_actor && !workerUnavailable) {
    if (typeof Worker === "undefined" || !CONFIG.workerUrl) return undefined;
    let worker: Worker;
    try {
      worker = new Worker(CONFIG.workerUrl);
    } catch (error) {
      workerUnavailable = true;
      console.warn(
        `maplibre-aspect could not create its web worker (${error}), ${WORKER_ADVICE}`,
      );
      return undefined;
    }
    const actor = new Actor<WorkerDispatch>(worker, new MainThreadDispatch());
    const fail = (reason: string) => {
      if (actor.failure) return;
      const error = new Error(
        `maplibre-aspect web worker failed (${reason}), ${WORKER_ADVICE}`,
      );
      actor.fail(error);
      worker.terminate();
      console.warn(error.message);
    };
    worker.onerror = (event) => {
      // once the worker answered it is running, and this is an error it reports from its own code
      if (!actor.received) {
        fail((event as ErrorEvent)?.message || "it did not start");
      }
    };
    worker.onmessageerror = () => fail("a message from it could not be read");
    _actor = actor;
  }
  return _actor;
}

/**
 * How long a request that fetches DEM tiles may take in the worker. Each DEM fetch has its own `timeoutMs`, but a
 * request may wait for several rounds of fetches one after another: the tile and its neighbors, the neighbors of
 * an ancestor for a tile that covers less than 2 DEM pixels, and, for a `sparse` source, one more round for each
 * zoom it falls back through.
 */
function requestTimeoutMs({
  timeoutMs,
  maxzoom,
  minzoom = 0,
  sparse,
}: DemManagerInitizlizationParameters): number {
  // a sparse fallback walks down one zoom per round, and the crop path of an extremely overzoomed tile can walk
  // twice, plus a couple of rounds of slack
  const rounds = 2 * (sparse ? Math.max(0, maxzoom - minzoom) + 1 : 1) + 2;
  return timeoutMs * rounds + PROCESSING_TIMEOUT_MS;
}

/**
 * Caches, decodes, and processes raster tiles in a shared web worker, or on the main thread where a web worker
 * cannot be used.
 */
export default class RemoteDemManager implements DemManager {
  managerId: number;
  options: DemManagerInitizlizationParameters;
  /** The actor of the web worker, once the first request started it */
  actor?: Actor<WorkerDispatch>;
  /** Renders tiles on the main thread, once it turned out a web worker cannot be used */
  fallback?: LocalDemManager;
  /** How long the worker may take on a request that fetches DEM tiles, in milliseconds */
  requestTimeoutMs: number;
  /** Resolves when the worker set up this manager, or rejects with why it could not */
  private initialized?: Promise<void>;

  constructor(options: DemManagerInitizlizationParameters) {
    this.managerId = ++id;
    this.options = options;
    this.requestTimeoutMs = requestTimeoutMs(options);
  }

  /** Resolves once this manager is ready to render tiles, in the web worker or on the main thread. */
  get loaded(): Promise<any> {
    const actor = this.connect();
    const initialized = this.initialized;
    if (!actor || !initialized) return Promise.resolve();
    return initialized.catch((error) => {
      if (error !== actor.failure) throw error;
    });
  }

  /**
   * The actor of the web worker, which is started and told about this manager the first time it is needed, or
   * `undefined` to render on the main thread with `fallback` instead.
   */
  private connect(): Actor<WorkerDispatch> | undefined {
    if (this.fallback) return undefined;
    if (!this.actor) {
      this.actor = this.options.actor || defaultActor();
      if (this.actor) this.initialize(this.actor);
    }
    if (this.actor && !this.actor.failure) return this.actor;
    this.fallback = new LocalDemManager(this.options);
    return undefined;
  }

  private initialize(actor: Actor<WorkerDispatch>) {
    const { demUrlPattern, cacheSize, encoding, maxzoom, minzoom, sparse } =
      this.options;
    this.initialized = actor.send(
      "init",
      [],
      new AbortController(),
      undefined,
      {
        demUrlPattern,
        cacheSize,
        encoding,
        maxzoom,
        minzoom,
        sparse,
        timeoutMs: this.options.timeoutMs,
        managerId: this.managerId,
      },
    );
    // a failed init also fails the requests sent after it, which report it
    this.initialized.catch(() => {});
  }

  /**
   * Runs a request in the web worker with `remote`, or on the main thread with `local` when a web worker cannot be
   * used, including when the worker fails while it has the request.
   */
  private request<T>(
    remote: (actor: Actor<WorkerDispatch>) => Promise<T>,
    local: (manager: LocalDemManager) => Promise<T>,
  ): Promise<T> {
    const actor = this.connect();
    if (!actor) return local(this.fallback!);
    return remote(actor).catch((error) => {
      if (!actor.failure || error !== actor.failure) throw error;
      this.connect();
      return local(this.fallback!);
    });
  }

  /**
   * Releases the cached tiles of this manager, in the web worker or on the main thread. A later request sets it up
   * again.
   */
  dispose() {
    if (this.fallback) {
      this.fallback.dispose();
    }
    const actor = this.actor;
    if (actor && this.initialized && !actor.failure) {
      actor
        .send("dispose", [], new AbortController(), undefined, this.managerId)
        .catch(() => {});
    }
    this.actor = undefined;
    this.initialized = undefined;
  }

  fetchTile = (
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse> =>
    this.request(
      (actor) =>
        actor.sendWithTimeout(
          this.requestTimeoutMs,
          "fetchTile",
          [],
          abortController,
          timer,
          this.managerId,
          z,
          x,
          y,
        ),
      (manager) => manager.fetchTile(z, x, y, abortController, timer),
    );
  fetchAndParseTile = (
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<DemTile> =>
    this.request(
      (actor) =>
        actor.sendWithTimeout(
          this.requestTimeoutMs,
          "fetchAndParseTile",
          [],
          abortController,
          timer,
          this.managerId,
          z,
          x,
          y,
        ),
      // like the copy the worker sends, so the caller cannot change the cached tile
      (manager) =>
        manager
          .fetchAndParseTile(z, x, y, abortController, timer)
          .then(copyDemTile),
    );
  fetchSharedDemTile = (
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse> =>
    this.request(
      (actor) =>
        actor.sendWithTimeout(
          this.requestTimeoutMs,
          "fetchSharedDemTile",
          [],
          abortController,
          timer,
          this.managerId,
          z,
          x,
          y,
        ),
      (manager) => manager.fetchSharedDemTile(z, x, y, abortController, timer),
    );
  fetchAspectPixels = (
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<AspectPixels> =>
    this.request(
      (actor) =>
        actor.sendWithTimeout(
          this.requestTimeoutMs,
          "fetchAspectPixels",
          [],
          abortController,
          timer,
          this.managerId,
          z,
          x,
          y,
          options,
        ),
      (manager) =>
        manager.fetchAspectPixels(z, x, y, options, abortController, timer),
    );
  fetchAspectTile = (
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    format: AspectTileFormat,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<AspectTile> =>
    this.request(
      (actor) =>
        actor.sendWithTimeout(
          this.requestTimeoutMs,
          "fetchAspectTile",
          [],
          abortController,
          timer,
          this.managerId,
          z,
          x,
          y,
          options,
          format,
        ),
      (manager) =>
        manager.fetchAspectTile(
          z,
          x,
          y,
          options,
          format,
          abortController,
          timer,
        ),
    );
}
