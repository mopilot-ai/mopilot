// Keeps the bots store open while a background pass runs: turning Bots off during the pass closes the store when the pass ends, so work that was in flight is always recorded before anything closes.

/**
 * @param {{ enabled: () => boolean, close: () => void }} o
 */
function createHolder({ enabled, close }) {
  let holds = 0;
  let pending = false;
  return {
    /** Runs one pass with the store held open; if Bots went off meanwhile, the store closes when the last pass ends. */
    async hold(work) {
      holds++;
      try {
        return await work();
      } finally {
        holds--;
        if (holds === 0 && pending) {
          pending = false;
          if (!enabled()) close();
        }
      }
    },
    /** Bots are off: closes now when nothing holds the store, otherwise when the last pass ends. */
    release() {
      if (holds > 0) pending = true;
      else close();
    },
    /** Bots are on: a close that was waiting is called off. */
    keep() {
      pending = false;
    },
  };
}

module.exports = { createHolder };
