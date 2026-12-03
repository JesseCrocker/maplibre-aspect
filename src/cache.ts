import { isAborted, onAbort } from "./utils";

interface CacheItem<V> {
  lastUsed: number;
  /** Requests still waiting for `item` to load, which cancel it once all of them are aborted */
  waiting: number;
  /** Set once `item` loaded, after which an aborted request no longer cancels or evicts it */
  loaded?: boolean;
  abortController?: AbortController;
  item: Promise<V>;
}

let num = 0;

/**
 * LRU Cache for CancelablePromises.
 * The underlying request is only canceled when all callers have canceled their usage of it.
 */
export default class AsyncCache<K, V> {
  maxSize: number;
  items: Map<K, CacheItem<V>>;

  constructor(maxSize: number = 100) {
    this.maxSize = maxSize;
    this.items = new Map<K, CacheItem<V>>();
  }

  size = () => this.items.size;

  get = (
    key: K,
    supplier: (key: K, abortController: AbortController) => Promise<V>,
    abortController: AbortController,
  ): Promise<V> => {
    // an abort listener added to a signal that is already aborted never runs, so the request could never give up
    // its share of the entry
    if (isAborted(abortController)) {
      return Promise.reject(new Error("aborted"));
    }
    let entry: CacheItem<V> | undefined = this.items.get(key);
    if (!entry) {
      const sharedAbortController = new AbortController();
      const value = supplier(key, sharedAbortController);
      const created: CacheItem<V> = {
        abortController: sharedAbortController,
        item: value,
        lastUsed: ++num,
        waiting: 1,
      };
      // registered before any request's own callbacks, so it runs before a request can see the value and abort
      value.then(
        () => (created.loaded = true),
        () => {},
      );
      entry = created;
      this.items.set(key, entry);
      this.prune();
    } else {
      entry.lastUsed = ++num;
      entry.waiting++;
    }
    const result = entry;
    const items = this.items;
    // only remove this entry: once it was evicted or canceled, a newer entry for the same key may have replaced it
    const remove = () => {
      if (items.get(key) === result) items.delete(key);
    };
    const value = result.item.then(
      (r) => r,
      (e) => {
        remove();
        return Promise.reject(e);
      },
    );
    let canceled = false;
    onAbort(abortController, () => {
      // a request that is aborted after the value loaded, like one still waiting for other tiles, gave up on work
      // that is already done, so the value stays cached for the other requests that use it
      if (result.abortController && !canceled && !result.loaded) {
        canceled = true;
        if (--result.waiting <= 0) {
          result.abortController?.abort();
          remove();
        }
      }
    });
    return value;
  };

  prune() {
    if (this.items.size > this.maxSize) {
      let minKey: K | undefined;
      let minUse = Infinity;
      this.items.forEach((value, key) => {
        if (value.lastUsed < minUse) {
          minUse = value.lastUsed;
          minKey = key;
        }
      });
      if (typeof minKey !== "undefined") {
        this.items.delete(minKey);
      }
    }
  }

  clear = () => this.items.clear();
}
