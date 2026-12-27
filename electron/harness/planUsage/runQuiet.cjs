// A usage command run quietly for a plan reader, on the Mac (electron/app/basicUsage.cjs) and on a Host (host/src/planUsage.mjs).
const os = require('node:os');
const { spawnQuiet } = require('../quietRun.cjs');

/** A usage command's output larger than this isn't kept. */
const MAX_OUTPUT = 64 * 1024;

/**
 * Run `argv` quietly in its own process group (killed whole on timeout), with its output: the reader's runner.
 * @param {string[]} argv @param {{ env: Record<string, string | undefined>, timeoutMs: number, maxOutput?: number }} o
 * @param {typeof spawnQuiet} [spawn]
 * @returns {Promise<{ code: number | null, output: string, timedOut: boolean }>}
 */
function runQuiet(argv, o, spawn = spawnQuiet) {
  return new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    const max = o.maxOutput ?? MAX_OUTPUT;
    spawn(
      argv,
      { cwd: os.tmpdir(), env: /** @type {Record<string, string>} */ (o.env), timeoutMs: o.timeoutMs, endsWithApp: true },
      {
        onData: (d) => {
          if (output.length < max) output += d.slice(0, max - output.length);
        },
        // nothing else stops it: a stop is the timeout
        onStopping: () => {
          timedOut = true;
        },
        onExit: ({ exitCode }) => resolve({ code: exitCode, output, timedOut }),
      },
    );
  });
}

module.exports = { runQuiet };
