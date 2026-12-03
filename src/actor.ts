import { Timer } from "./performance";
import type { IsTransferrable, Timing } from "./types";
import {
  closeBitmap,
  isAborted,
  isNotFound,
  onAbort,
  withTimeout,
} from "./utils";

let id = 0;

interface Cancel {
  type: "cancel";
  id: number;
}
interface Response {
  type: "response";
  id: number;
  error?: string;
  /** HTTP status of the response that caused `error`, so a 404 can still be told apart across threads */
  errorStatus?: number;
  response?: any;
  timings: Timing;
}
interface Request {
  type: "request";
  id?: number;
  name: string;
  args: any[];
}
type Message = Cancel | Response | Request;

type MethodsReturning<T, R> = {
  [K in keyof T]: T[K] extends (...args: any) => R ? T[K] : never;
};
type Head<T extends any[]> = T extends [...infer Head, any] ? Head : any[];

/**
 * The message of an error to send to the other side, which rebuilds it as an `Error` with that message. Leaves out
 * the "Error: " prefixes that `toString()` adds, here or in another plugin's actor like maplibre-contour's, so errors
 * that cross several actors do not pile them up.
 */
function errorMessage(e: any): string {
  if (typeof e?.message !== "string") return String(e) || "error";
  const message = e.message.replace(/^(Error: )+/, "");
  const name = typeof e.name === "string" ? e.name : "Error";
  return (
    (name && name !== "Error" ? `${name}: ${message}` : message) || "error"
  );
}

/** Closes the `ImageBitmap`s a response carries, or would have transferred, when nothing will use them. */
function releaseTransferrables(response: unknown) {
  (response as IsTransferrable | undefined)?.transferrables?.forEach(
    closeBitmap,
  );
}

/**
 * Utility for sending messages to a remote instance of `<T>` running in a web worker
 * from the main thread, or in the main thread running from a web worker.
 */
export default class Actor<T> {
  callbacks: {
    [id: number]: (
      error: Error | undefined,
      message: any,
      timings?: Timing,
    ) => void;
  };
  cancels: { [id: number]: AbortController };
  dest: Worker;
  /** Default timeout of a request, in milliseconds */
  timeoutMs: number;
  /** Whether a message came from the other side, which shows it is running */
  received = false;
  /** Why the other side can no longer answer, once it failed: every request then rejects with this error right away */
  failure?: Error;
  constructor(dest: Worker, dispatcher: any, timeoutMs: number = 20_000) {
    this.callbacks = {};
    this.cancels = {};
    this.dest = dest;
    this.timeoutMs = timeoutMs;
    this.dest.onmessage = async ({ data }) => {
      const message: Message = data;
      this.received = true;
      if (message.type === "cancel") {
        const cancel = this.cancels[message.id];
        delete this.cancels[message.id];
        cancel?.abort();
      } else if (message.type === "response") {
        const callback = this.callbacks[message.id];
        delete this.callbacks[message.id];
        if (callback) {
          callback(
            message.error
              ? Object.assign(
                  new Error(message.error),
                  typeof message.errorStatus === "number"
                    ? { status: message.errorStatus }
                    : {},
                )
              : undefined,
            message.response,
            message.timings,
          );
        } else {
          // the request was canceled while the response was on its way, so nothing will use what it carries
          releaseTransferrables(message.response);
        }
      } else if (message.type === "request") {
        const timer = new Timer("worker");
        // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
        const handler: Function = (dispatcher as any)[message.name];
        const abortController = new AbortController();
        const request = handler.apply(handler, [
          ...message.args,
          abortController,
          timer,
        ]);
        const url = `${message.name}_${message.id}`;
        if (message.id && request) {
          this.cancels[message.id] = abortController;
          try {
            const response = await request;
            if (abortController.signal.aborted) {
              // the other side canceled the request and stopped waiting for it, so release the response here
              // instead of sending it
              releaseTransferrables(response);
              return;
            }
            const transferrables = (response as IsTransferrable)
              ?.transferrables;
            this.postMessage(
              {
                id: message.id,
                type: "response",
                response,
                timings: timer.finish(url),
              },
              transferrables,
            );
          } catch (e: any) {
            this.postMessage({
              id: message.id,
              type: "response",
              error: errorMessage(e),
              // a 404 that already lost its status, like one from maplibre-contour's worker, is still a 404
              errorStatus:
                typeof e?.status === "number"
                  ? e.status
                  : isNotFound(e)
                    ? 404
                    : undefined,
              timings: timer.finish(url),
            });
          } finally {
            delete this.cancels[message.id];
          }
        }
      }
    };
  }

  postMessage(message: Message, transferrables?: Transferable[]) {
    if (this.failure) return;
    this.dest.postMessage(message, transferrables || []);
  }

  /**
   * Marks the other side as failed, like a web worker that could not start: rejects every pending request with
   * `error`, aborts the requests the other side was waiting for, and makes later requests reject with `error` right
   * away instead of waiting for their timeout.
   */
  fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    const callbacks = this.callbacks;
    const cancels = this.cancels;
    this.callbacks = {};
    this.cancels = {};
    for (const key in callbacks) callbacks[key](error, undefined);
    for (const key in cancels) cancels[key].abort();
  }

  /** Invokes a method by name with a set of arguments in the remote context. */
  send<
    R,
    M extends MethodsReturning<T, Promise<R>>,
    K extends keyof M & string,
    P extends Head<Parameters<M[K]>>,
  >(
    name: K,
    transferrables: Transferable[],
    abortController: AbortController,
    timer?: Timer,
    ...args: P
  ): Promise<R> {
    return this.sendWithTimeout<R, M, K, P>(
      this.timeoutMs,
      name,
      transferrables,
      abortController,
      timer,
      ...args,
    );
  }

  /**
   * Invokes a method by name with a set of arguments in the remote context, and gives up on it after `timeoutMs`
   * milliseconds instead of the actor's default timeout. `Infinity` never gives up, for a request that is already
   * bounded by timeouts of its own.
   */
  sendWithTimeout<
    R,
    M extends MethodsReturning<T, Promise<R>>,
    K extends keyof M & string,
    P extends Head<Parameters<M[K]>>,
  >(
    timeoutMs: number,
    name: K,
    transferrables: Transferable[],
    abortController: AbortController,
    timer?: Timer,
    ...args: P
  ): Promise<R> {
    if (this.failure) return Promise.reject(this.failure);
    // the abort listener below would never run for a signal that is already aborted, so the other side would do
    // the whole request for nothing
    if (isAborted(abortController)) {
      return Promise.reject(new Error("aborted"));
    }
    const thisId = ++id;
    const value: Promise<R> = new Promise((resolve, reject) => {
      this.postMessage(
        { id: thisId, type: "request", name, args },
        transferrables,
      );
      this.callbacks[thisId] = (error, result, timings) => {
        if (timings) timer?.addAll(timings);
        if (error) reject(error);
        else resolve(result);
      };
    });

    onAbort(abortController, () => {
      delete this.callbacks[thisId];
      this.postMessage({ id: thisId, type: "cancel" });
    });

    return withTimeout(
      timeoutMs,
      value,
      abortController,
      `Worker request "${name}"`,
    );
  }
}
