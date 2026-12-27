// Whether this Mac is in a dark wake (Power Nap, maintenance: apps and the network run, the screen and a person do not), as macOS itself says.
const { execFile } = require('node:child_process');

/**
 * `pmset -g systemstate` names what the system can do at this moment. A dark wake has no Graphics, as `pmset -g log` shows it: "DarkWake [CDNP]" beside "Wake [CDNVA]".
 * @param {{ platform?: string, run?: (file: string, args: string[], opts: { timeout: number }, done: (error: unknown, out: string) => void) => unknown }} [o] replaced in tests
 * @returns {Promise<boolean | null>} null where it cannot be told: not a Mac, or no answer within two seconds
 */
function inDarkWake({ platform = process.platform, run = /** @type {any} */ (execFile) } = {}) {
  if (platform !== 'darwin') return Promise.resolve(null);
  return new Promise((resolve) => {
    run('/usr/bin/pmset', ['-g', 'systemstate'], { timeout: 2000 }, (error, out) => {
      const can = error ? null : /Capabilities are:(.*)/.exec(String(out));
      resolve(can ? !/\bGraphics\b/.test(can[1]) : null);
    });
  });
}

module.exports = { inDarkWake };
