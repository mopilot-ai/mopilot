// The main-thread side of the Claude turns worker (claudeTurnsWorkerMain.cjs): one lazily started worker thread, each
// request answered by id. A worker that cannot start or dies fails its requests with `workerDown`, so the caller reads
// them in-process instead; after repeated failures the worker is not tried again. One that ran out of memory is another matter:
// what it could not hold, main cannot either, and the chats it was reading beside that one are read again.
const path = require('node:path');
const { Worker, SHARE_ENV } = require('node:worker_threads');

/** Consecutive workers lost before reading in-process for good. */
const MAX_LOST = 2;

/** The memory the worker's reads may hold (MB). Past it the thread ends alone; without a limit of its own, it takes the app with it. */
const HEAP_MB = 2048;

/** @param {{ makeWorker?: (file: string, options: object) => any }} [o] */
function createTurnsWorker(o = {}) {
  const make = o.makeWorker ?? ((file, options) => new Worker(file, options));
  /** @type {any} */
  let worker = null;
  let lost = 0;
  let nextId = 1;
  /** @type {Map<number, { req: any, resolve: (page: any) => void, reject: (error: unknown) => void }>} */
  const pending = new Map();
  /** @type {Promise<void> | null} while requests are asked again one at a time (outOfMemory), the others wait for them */
  let apart = null;

  const down = (message) => Object.assign(new Error(message), { workerDown: true });
  function drop(w, message) {
    if (worker !== w) return;
    worker = null;
    lost++;
    for (const p of pending.values()) p.reject(down(message));
    pending.clear();
  }

  /**
   * The worker ran out of memory: the next request gets a new one. Which of its requests was too large is not known, so when there were
   * several each is asked again with a worker to itself; one that was alone fails, and is not read in main either.
   */
  function outOfMemory(w) {
    if (worker !== w) return;
    worker = null;
    const left = [...pending.values()];
    pending.clear();
    if (left.length === 1) return left[0].reject(new Error('This chat is too large to read'));
    let turn = Promise.resolve();
    for (const p of left) turn = turn.then(() => ask(p.req).then(p.resolve, p.reject));
    apart = turn.then(() => void (apart = null));
  }

  function start() {
    // the live environment, so a config folder changed after the start (CLAUDE_CONFIG_DIR) is the one it reads
    const w = make(path.join(__dirname, 'claudeTurnsWorkerMain.cjs'), {
      env: SHARE_ENV,
      workerData: { resourcesPath: process.resourcesPath },
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
    });
    w.on('message', (m) => {
      if (worker !== w) return;
      if (m.ok) lost = 0;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.page);
      else {
        if (m.code !== undefined) m.error.code = m.code;
        // a thread that could not load the core: the read goes on in main, and it is as good as lost, since each read is parsed twice
        if (m.code === 'CORE_UNAVAILABLE') {
          m.error.workerDown = true;
          if (++lost >= MAX_LOST) {
            drop(w, 'the Claude turns worker has no core');
            w.terminate();
          }
        }
        p.reject(m.error);
      }
    });
    w.on('error', (error) =>
      error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? outOfMemory(w) : drop(w, `the Claude turns worker failed: ${error?.message ?? error}`),
    );
    w.on('exit', () => drop(w, 'the Claude turns worker exited'));
    // an idle worker does not keep the app from quitting
    w.unref();
    worker = w;
    return w;
  }

  /** One request. @returns {Promise<any>} */
  function ask(req) {
    if (lost >= MAX_LOST) return Promise.reject(down('the Claude turns worker is not available'));
    let w;
    try {
      w = worker ?? start();
    } catch (error) {
      lost++;
      return Promise.reject(down(`the Claude turns worker did not start: ${error?.message ?? error}`));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { req, resolve, reject });
      try {
        w.postMessage({ id, req });
      } catch (error) {
        // a request the thread cannot take (not cloneable) fails alone, and is read in this thread
        pending.delete(id);
        reject(down(`the Claude turns worker could not take a request: ${error?.message ?? error}`));
      }
    });
  }

  return {
    /** @returns {Promise<any>} the page of turns */
    read: (req) => (apart ? apart.then(() => ask(req)) : ask(req)),
    close() {
      const w = worker;
      worker = null;
      for (const p of pending.values()) p.reject(down('the Claude turns worker was closed'));
      pending.clear();
      w?.terminate();
    },
  };
}

/** The worker the app uses: Electron's main process has threads to spare and the real SDK; plain Node (the unit tests) reads in-process. */
const appTurnsWorker = (versions = process.versions) => (versions.electron ? createTurnsWorker() : null);

module.exports = { createTurnsWorker, appTurnsWorker, MAX_LOST, HEAP_MB };
