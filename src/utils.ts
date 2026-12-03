import type {
  AspectPixels,
  AspectTile,
  DemTile,
  TransferrableAspectPixels,
  TransferrableAspectTile,
  TransferrableDemTile,
} from "./types";

export function prepareDemTile(
  promise: Promise<DemTile>,
  copy: boolean,
): Promise<TransferrableDemTile> {
  return promise.then(({ data, ...rest }) => {
    let newData = data;
    if (copy) {
      newData = new Float32Array(data.length);
      newData.set(data);
    }
    return { ...rest, data: newData, transferrables: [newData.buffer] };
  });
}

/** A copy of a DEM tile, which can be changed or transferred without changing the original. */
export function copyDemTile({ width, height, data }: DemTile): DemTile {
  return { width, height, data: data.slice() };
}

export function prepareAspectPixels(
  promise: Promise<AspectPixels>,
): Promise<TransferrableAspectPixels> {
  // LocalDemManager renders a fresh buffer for each request, so it is safe to transfer
  return promise.then((pixels) => ({
    ...pixels,
    transferrables: [pixels.data.buffer],
  }));
}

export function prepareAspectTile(
  promise: Promise<AspectTile>,
): Promise<TransferrableAspectTile> {
  // LocalDemManager encodes a fresh image for each request, so it is safe to transfer
  return promise.then((tile) => ({
    ...tile,
    transferrables: [tile.data],
  }));
}

let supportsOffscreenCanvas: boolean | null = null;

export function offscreenCanvasSupported(): boolean {
  if (supportsOffscreenCanvas == null) {
    supportsOffscreenCanvas =
      typeof OffscreenCanvas !== "undefined" &&
      new OffscreenCanvas(1, 1).getContext("2d") &&
      typeof createImageBitmap === "function";
  }

  return supportsOffscreenCanvas || false;
}

let useVideoFrame: boolean | null = null;

export function shouldUseVideoFrame(): boolean {
  if (useVideoFrame == null) {
    useVideoFrame = false;
    // if webcodec is supported, AND if the browser mangles getImageData results
    // (ie. safari with increased privacy protections) then use webcodec VideoFrame API
    if (offscreenCanvasSupported() && typeof VideoFrame !== "undefined") {
      const size = 5;
      const canvas = new OffscreenCanvas(5, 5);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context) {
        for (let i = 0; i < size * size; i++) {
          const base = i * 4;
          context.fillStyle = `rgb(${base},${base + 1},${base + 2})`;
          context.fillRect(i % size, Math.floor(i / size), 1, 1);
        }
        const data = context.getImageData(0, 0, size, size).data;
        for (let i = 0; i < size * size * 4; i++) {
          if (i % 4 !== 3 && data[i] !== i) {
            useVideoFrame = true;
            break;
          }
        }
      }
    }
  }

  return useVideoFrame || false;
}

/** The longest delay `setTimeout` supports: a longer one fires right away. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Rejects when `value` takes longer than `timeoutMs` milliseconds, aborting `abortController`, or when
 * `abortController` is aborted, including when it already was. A `timeoutMs` of `Infinity` only rejects when aborted.
 */
export function withTimeout<T>(
  timeoutMs: number,
  value: Promise<T>,
  abortController?: AbortController,
  description?: string,
): Promise<T> {
  // an abort listener added to a signal that is already aborted never runs
  if (isAborted(abortController)) {
    value.catch(() => {});
    return Promise.reject(new Error("aborted"));
  }
  let reject: (error: Error) => void = () => {};
  const timeout =
    timeoutMs < Infinity
      ? setTimeout(
          () => {
            reject(
              new Error(
                `${description ? `${description} ` : ""}timed out after ${timeoutMs}ms`,
              ),
            );
            abortController?.abort();
          },
          Math.min(timeoutMs, MAX_TIMEOUT_MS),
        )
      : undefined;
  onAbort(abortController, () => {
    reject(new Error("aborted"));
    clearTimeout(timeout);
  });
  const cancelPromise: Promise<any> = new Promise((_, rej) => {
    reject = rej;
  });
  return Promise.race([
    cancelPromise,
    value.finally(() => clearTimeout(timeout)),
  ]);
}

/**
 * Rejects as soon as `abortController` is aborted, even while `value`, which may be shared with other requests,
 * keeps going, so the caller (like maplibre waiting for a tile) is not held up by work it no longer needs.
 */
export function abortable<T>(
  value: Promise<T>,
  abortController: AbortController,
): Promise<T> {
  return withTimeout(Infinity, value, abortController);
}

/**
 * Closes `value` if it is an `ImageBitmap`, which otherwise holds on to its pixels until it is garbage collected.
 * Ignores anything else.
 */
export function closeBitmap(value: unknown) {
  if (typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap) {
    value.close();
  }
}

export function onAbort(
  abortController?: AbortController,
  action?: () => void,
) {
  if (action) {
    abortController?.signal.addEventListener("abort", action);
  }
}

export function isAborted(abortController?: AbortController): boolean {
  return Boolean(abortController?.signal?.aborted);
}

export function parseUrl(url: string): [number, number, number] {
  const [, z, x, y] = /\/\/(\d+)\/(\d+)\/(\d+)/.exec(url) || [];
  return [Number(z), Number(x), Number(y)];
}

/** Substitutes `{z}`, `{x}` and `{y}` in a tile URL template. */
export function tileUrl(
  pattern: string,
  z: number,
  x: number,
  y: number,
): string {
  return pattern
    .replace("{z}", z.toString())
    .replace("{x}", x.toString())
    .replace("{y}", y.toString());
}

/** An `Error` that carries the HTTP status of the response that caused it. */
export function httpError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

/**
 * Whether a DEM tile request failed because the tileset does not have that tile, as a sparse tileset that only
 * holds its higher zooms where there is data answers, and not because it could not be fetched.
 *
 * Errors that crossed a worker boundary lose their `status`, so this also recognizes the message that
 * maplibre-aspect and maplibre-contour use for a failed response.
 */
export function isNotFound(error: unknown): boolean {
  const { status, message } = (error || {}) as {
    status?: number;
    message?: string;
  };
  return (
    status === 404 ||
    (typeof message === "string" && /Bad response: 404\b/.test(message))
  );
}
