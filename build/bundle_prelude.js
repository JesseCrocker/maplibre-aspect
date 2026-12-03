/* eslint-disable */

var shared, worker, mlaspect;
// define gets called three times: one for each chunk. we rely on the order
// they're imported to know which is which
function define(_, chunk) {
  if (!shared) {
    shared = chunk;
  } else if (!worker) {
    worker = chunk;
  } else {
    var workerBundleString =
      "var sharedChunk = {}; (" +
      shared +
      ")(sharedChunk); (" +
      worker +
      ")(sharedChunk);";

    var sharedChunk = {};
    shared(sharedChunk);
    mlaspect = chunk(sharedChunk);
    // loading the module must never throw: where the worker url cannot be created, like in jsdom which has no
    // URL.createObjectURL, it stays empty and AspectSource renders tiles on the main thread
    if (
      typeof window !== "undefined" &&
      typeof Blob === "function" &&
      window.URL &&
      typeof window.URL.createObjectURL === "function"
    ) {
      try {
        mlaspect.workerUrl = window.URL.createObjectURL(
          new Blob([workerBundleString], { type: "text/javascript" }),
        );
      } catch (e) {
        // leave the worker url empty
      }
    }
  }
}
