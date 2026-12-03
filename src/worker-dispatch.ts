import type Actor from "./actor";
import { LocalDemManager } from "./local-dem-manager";
import type { Timer } from "./performance";
import { fetchHttpTile, isCustomProtocol } from "./protocols";
import type { MainThreadDispatch } from "./remote-dem-manager";
import type {
  AspectTileFormat,
  FetchResponse,
  InitMessage,
  NormalizedAspectTileOptions,
  TransferrableAspectPixels,
  TransferrableAspectTile,
  TransferrableDemTile,
} from "./types";
import {
  prepareAspectPixels,
  prepareAspectTile,
  prepareDemTile,
} from "./utils";

const noManager = (managerId: number): Promise<any> =>
  Promise.reject(new Error(`No manager registered for ${managerId}`));

/**
 * Receives messages from an actor in the web worker.
 */
export default class WorkerDispatch {
  /** There is one worker shared between all managers in the main thread using the plugin, so need to store each of their configurations. */
  managers: { [id: number]: LocalDemManager } = {};
  /** Sends requests back to the main thread, to get tiles from maplibre protocols that are only registered there. */
  mainThread?: Actor<MainThreadDispatch>;

  constructor(mainThread?: Actor<MainThreadDispatch>) {
    this.mainThread = mainThread;
  }

  init = (message: InitMessage, _: AbortController): Promise<void> => {
    this.managers[message.managerId] = new LocalDemManager({
      ...message,
      getTile: (url: string, abortController: AbortController) => {
        if (!isCustomProtocol(url)) {
          return fetchHttpTile(url, abortController);
        }
        if (!this.mainThread) {
          return Promise.reject(
            new Error(
              `Cannot request ${url}: no connection to the main thread`,
            ),
          );
        }
        // LocalDemManager already gives up on the tile after its own timeoutMs, which may be longer than the
        // actor's default timeout
        return this.mainThread.sendWithTimeout(
          Infinity,
          "fetchProtocolTile",
          [],
          abortController,
          undefined,
          url,
        );
      },
    });
    return Promise.resolve();
  };

  /** Forgets a manager and releases the tiles it cached. */
  dispose = (managerId: number, _: AbortController): Promise<void> => {
    const manager = this.managers[managerId];
    if (manager) {
      manager.dispose();
      delete this.managers[managerId];
    }
    return Promise.resolve();
  };

  fetchTile = (
    managerId: number,
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse> =>
    this.managers[managerId]?.fetchTile(z, x, y, abortController, timer) ||
    noManager(managerId);

  fetchSharedDemTile = (
    managerId: number,
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<FetchResponse> =>
    this.managers[managerId]?.fetchSharedDemTile(
      z,
      x,
      y,
      abortController,
      timer,
    ) || noManager(managerId);

  fetchAndParseTile = (
    managerId: number,
    z: number,
    x: number,
    y: number,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<TransferrableDemTile> =>
    prepareDemTile(
      this.managers[managerId]?.fetchAndParseTile(
        z,
        x,
        y,
        abortController,
        timer,
      ) || noManager(managerId),
      true,
    );

  fetchAspectPixels = (
    managerId: number,
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<TransferrableAspectPixels> =>
    prepareAspectPixels(
      this.managers[managerId]?.fetchAspectPixels(
        z,
        x,
        y,
        options,
        abortController,
        timer,
      ) || noManager(managerId),
    );

  fetchAspectTile = (
    managerId: number,
    z: number,
    x: number,
    y: number,
    options: NormalizedAspectTileOptions,
    format: AspectTileFormat,
    abortController: AbortController,
    timer?: Timer,
  ): Promise<TransferrableAspectTile> =>
    prepareAspectTile(
      this.managers[managerId]?.fetchAspectTile(
        z,
        x,
        y,
        options,
        format,
        abortController,
        timer,
      ) || noManager(managerId),
    );
}
