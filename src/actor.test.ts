import Actor from "./actor";
import { Timer } from "./performance";
import { onAbort } from "./utils";

class Local {
  received: any[][] = [];
  localAction = (
    x: number,
    y: number,
    z: number,
    _: AbortController,
  ): Promise<void> => {
    this.received.push([x, y, z]);
    return Promise.resolve();
  };
}

class Remote {
  received: any[][] = [];
  canceled = false;
  remoteAction = (
    x: number,
    y: number,
    z: number,
    _: AbortController,
  ): Promise<void> => {
    this.received.push([x, y, z]);
    return Promise.resolve();
  };
  remotePromise = (
    x: number,
    abortController?: AbortController,
    timer?: Timer,
  ): Promise<number> => {
    const oldNow = performance.now;
    if (timer) timer.timeOrigin = 100;
    performance.now = () => oldNow() - 100;
    const finish = timer?.marker("fetch");
    performance.now = () => oldNow() - 99;
    finish?.();
    performance.now = () => oldNow() + 2;
    onAbort(abortController, () => {
      throw new Error("not expected");
    });
    return Promise.resolve(x);
  };
  remoteFail = (): Promise<number> => Promise.reject(new Error("error"));
  remoteNever = (abortController?: AbortController): Promise<number> => {
    onAbort(abortController, () => (this.canceled = true));
    return new Promise(() => {});
  };
}

test("send and cancel messages", async () => {
  performance.now = () => 1;
  const remote = new Remote();
  const local = new Local();
  const workerFromMainThread: Worker = {} as any as Worker;
  const mainThreadFromWorker: Worker = {} as any as Worker;
  workerFromMainThread.postMessage = (data) =>
    //@ts-expect-error handle data
    mainThreadFromWorker?.onmessage?.({ data });
  mainThreadFromWorker.postMessage = (data) =>
    //@ts-expect-error handle data
    workerFromMainThread?.onmessage?.({ data });
  const mainActor = new Actor<Remote>(workerFromMainThread, local);
  const workerActor = new Actor<Local>(mainThreadFromWorker, remote);
  mainActor.send("remoteAction", [], new AbortController(), undefined, 1, 2, 3);
  expect(remote.received).toEqual([[1, 2, 3]]);
  workerActor.send(
    "localAction",
    [],
    new AbortController(),
    undefined,
    4,
    3,
    2,
  );
  expect(local.received).toEqual([[4, 3, 2]]);
  const timer = new Timer("main");
  timer.timeOrigin = 0;
  expect(
    await mainActor.send("remotePromise", [], new AbortController(), timer, 9),
  ).toBe(9);
  expect(timer.finish("url")).toMatchObject({
    duration: 2,
    fetch: 1,
    marks: {
      fetch: [[1, 2]],
      main: [[1, 3]],
    },
  });
  const abortController = new AbortController();
  let resolveThrew;
  const threw = new Promise<boolean>((res) => (resolveThrew = res));
  mainActor.send("remoteNever", [], abortController).catch(resolveThrew);
  expect(remote.canceled).toBeFalsy();
  abortController.abort();
  expect(remote.canceled).toBeTruthy();
  expect(threw).resolves.toBeTruthy();
  // the message of an error is passed on without piling up "Error: " prefixes
  await expect(
    mainActor.send("remoteFail", [], new AbortController()),
  ).rejects.toThrow(/^error$/);
});

function actorPair<L, R>(local: L, remote: R) {
  const workerFromMainThread: Worker = {} as any as Worker;
  const mainThreadFromWorker: Worker = {} as any as Worker;
  workerFromMainThread.postMessage = (data) =>
    mainThreadFromWorker?.onmessage?.({ data } as any);
  mainThreadFromWorker.postMessage = (data) =>
    workerFromMainThread?.onmessage?.({ data } as any);
  return {
    mainActor: new Actor<R>(workerFromMainThread, local),
    workerActor: new Actor<L>(mainThreadFromWorker, remote),
  };
}

class Failing {
  notFound = (): Promise<number> =>
    Promise.reject(new Error("Error: Bad response: 404 for dem://1/2/3"));
  withStatus = (): Promise<number> =>
    Promise.reject(Object.assign(new Error("gone"), { status: 410 }));
  typeError = (): Promise<number> =>
    Promise.reject(new TypeError("x is undefined"));
  rejectString = (): Promise<number> => Promise.reject("just a string");
}

test("errors keep their status and message across the worker boundary", async () => {
  const { mainActor } = actorPair(new Local(), new Failing());
  // a 404 that lost its status, like one that crossed maplibre-contour's worker boundary, gets it back
  const notFound: any = await mainActor
    .send("notFound", [], new AbortController())
    .catch((e) => e);
  expect(notFound.status).toBe(404);
  expect(notFound.message).toBe("Bad response: 404 for dem://1/2/3");
  const withStatus: any = await mainActor
    .send("withStatus", [], new AbortController())
    .catch((e) => e);
  expect(withStatus.status).toBe(410);
  expect(withStatus.message).toBe("gone");
  const typeError: any = await mainActor
    .send("typeError", [], new AbortController())
    .catch((e) => e);
  expect(typeError.status).toBeUndefined();
  expect(typeError.message).toBe("TypeError: x is undefined");
  await expect(
    mainActor.send("rejectString", [], new AbortController()),
  ).rejects.toThrow(/^just a string$/);
});

test("an error does not pile up prefixes when it crosses several actors", async () => {
  // main thread -> worker -> main thread, like a DEM tile from a maplibre protocol
  class Relay {
    actor?: Actor<Failing>;
    relay = (abortController: AbortController): Promise<number> =>
      this.actor!.send("notFound", [], abortController);
  }
  const relay = new Relay();
  const first = actorPair(new Local(), relay);
  const second = actorPair(new Local(), new Failing());
  relay.actor = second.mainActor;
  const error: any = await first.mainActor
    .send("relay", [], new AbortController())
    .catch((e) => e);
  expect(error.message).toBe("Bad response: 404 for dem://1/2/3");
  expect(error.status).toBe(404);
});

describe("timeouts", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("a request times out after the actor's timeout", async () => {
    const remote = new Remote();
    const { mainActor } = actorPair(new Local(), remote);
    const result: Promise<any> = mainActor
      .send("remoteNever", [], new AbortController())
      .catch((e) => e);
    await jest.advanceTimersByTimeAsync(20_000);
    expect((await result).message).toBe(
      'Worker request "remoteNever" timed out after 20000ms',
    );
    expect(remote.canceled).toBe(true);
  });

  test("a request can have its own timeout, or none", async () => {
    const remote = new Remote();
    const { mainActor } = actorPair(new Local(), remote);
    let settled = false;
    const longer: Promise<any> = mainActor
      .sendWithTimeout(60_000, "remoteNever", [], new AbortController())
      .catch((e) => e);
    const never = mainActor
      .sendWithTimeout(Infinity, "remoteNever", [], new AbortController())
      .finally(() => (settled = true));
    never.catch(() => {});
    await jest.advanceTimersByTimeAsync(59_999);
    expect(remote.canceled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect((await longer).message).toBe(
      'Worker request "remoteNever" timed out after 60000ms',
    );
    await jest.advanceTimersByTimeAsync(1e10);
    expect(settled).toBe(false);
  });
});

test("fail() rejects pending and later requests right away", async () => {
  const remote = new Remote();
  const { mainActor, workerActor } = actorPair(new Local(), remote);
  expect(mainActor.received).toBe(false);
  await mainActor.send(
    "remotePromise",
    [],
    new AbortController(),
    undefined,
    1,
  );
  expect(mainActor.received).toBe(true);
  expect(workerActor.received).toBe(true);

  const pending = mainActor
    .send("remoteNever", [], new AbortController())
    .catch((e) => e);
  const failure = new Error("worker failed");
  mainActor.fail(failure);
  expect(await pending).toBe(failure);
  expect(mainActor.failure).toBe(failure);
  await expect(
    mainActor.send("remotePromise", [], new AbortController(), undefined, 1),
  ).rejects.toBe(failure);
  // the first failure sticks
  mainActor.fail(new Error("again"));
  expect(mainActor.failure).toBe(failure);
});

test("fail() aborts the requests the other side was waiting for", async () => {
  const local = new Remote();
  const { mainActor, workerActor } = actorPair(local, new Local());
  const request = new AbortController();
  workerActor.send("remoteNever", [], request).catch(() => {});
  expect(local.canceled).toBe(false);
  mainActor.fail(new Error("worker failed"));
  expect(local.canceled).toBe(true);
  // a failed worker is terminated, so nothing answers this request: stop its timeout so jest can exit
  request.abort();
});

test("a request whose abort controller is already aborted is never sent", async () => {
  const remote = new Remote();
  const { mainActor } = actorPair(new Local(), remote);
  const postMessage = jest.spyOn(mainActor.dest, "postMessage");
  const abortController = new AbortController();
  abortController.abort();
  await expect(
    mainActor.send("remoteAction", [], abortController, undefined, 1, 2, 3),
  ).rejects.toThrow("aborted");
  expect(postMessage).not.toHaveBeenCalled();
  expect(remote.received).toEqual([]);
  expect(Object.keys(mainActor.callbacks)).toHaveLength(0);
});

describe("ImageBitmaps of canceled requests", () => {
  const g = globalThis as any;
  class FakeBitmap {
    close = jest.fn();
  }
  beforeEach(() => (g.ImageBitmap = FakeBitmap));
  afterEach(() => delete g.ImageBitmap);

  test("are closed by the side that canceled the request when they arrive anyway", () => {
    const { mainActor } = actorPair(new Local(), new Remote());
    const bitmap = new FakeBitmap();
    // a response that was on its way when its request was canceled has no callback left
    mainActor.dest.onmessage!({
      data: {
        type: "response",
        id: 123456,
        response: { data: bitmap, transferrables: [bitmap] },
        timings: {},
      },
    } as any);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  test("are closed by the side that ran the request instead of being sent", async () => {
    const bitmap = new FakeBitmap();
    let finish: () => void = () => {};
    class Rendering {
      render = (): Promise<any> =>
        new Promise((resolve) => {
          finish = () => resolve({ data: bitmap, transferrables: [bitmap] });
        });
    }
    const { mainActor, workerActor } = actorPair(new Local(), new Rendering());
    const workerPostMessage = jest.spyOn(workerActor.dest, "postMessage");
    const abortController = new AbortController();
    const result = mainActor.send("render", [], abortController);
    result.catch(() => {});
    abortController.abort();
    await expect(result).rejects.toThrow("aborted");
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(workerPostMessage).not.toHaveBeenCalled();
    expect(Object.keys(workerActor.cancels)).toHaveLength(0);
  });
});
