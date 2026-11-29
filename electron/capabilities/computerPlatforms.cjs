// Which systems MoPilot's computer use runs on, and what every other one says instead: the one place a system's support is decided.
// A helper for another system plugs in here and in ComputerHelper's launch (computer.cjs), speaking the same JSON-RPC protocol as
// the macOS helper (native/helper); docs/computer-use-platforms.md says what a Windows helper needs.

/** @typedef {{ supported: true } | { supported: false, reasonCode: 'computer.windows' | 'computer.platform', reason: string, startError: string }} ComputerSupport */

/**
 * Whether MoPilot's computer use has a helper on `platform`, and if not, why: Windows has none built yet; Linux and the rest have none.
 * @param {string} platform
 * @returns {ComputerSupport}
 */
function computerSupport(platform) {
  if (platform === 'darwin') return { supported: true };
  if (platform === 'win32')
    return {
      supported: false,
      reasonCode: 'computer.windows',
      reason: "MoPilot's computer use is not built for Windows yet.",
      startError: 'computer use is not built for Windows yet',
    };
  const where = platform === 'linux' ? 'Linux' : 'this system';
  return {
    supported: false,
    reasonCode: 'computer.platform',
    reason: `MoPilot's computer use is unavailable on ${where}.`,
    startError: `computer use is unavailable on ${where}`,
  };
}

/** Throws why computer use cannot start on `platform`, when it cannot. @param {string} platform */
function assertComputerSupport(platform) {
  const support = computerSupport(platform);
  if (!support.supported) throw new Error(support.startError);
}

module.exports = { computerSupport, assertComputerSupport };
