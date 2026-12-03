import { isAborted, onAbort } from "./utils";

interface CacheItem<V> {
  lastUsed: number;
  waiting: number;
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
      entry = {
        abortController: sharedAbortController,
        item: value,
        lastUsed: ++num,
        waiting: 1,
      };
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
      if (result.abortController && !canceled) {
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
