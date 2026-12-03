import Actor from "./actor";
import type { MainThreadDispatch } from "./remote-dem-manager";
import WorkerDispatch from "./worker-dispatch";

const g: any =
  typeof self !== "undefined"
    ? self
    : typeof window !== "undefined"
      ? window
      : global;

const dispatch = new WorkerDispatch();
g.actor = new Actor<MainThreadDispatch>(g, dispatch);
dispatch.mainThread = g.actor;
