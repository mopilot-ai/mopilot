// Which systems MoPilot's computer use runs on, and what every other one says instead: the one place a system's support is decided.
// macOS runs the Swift helper (native/helper); Windows runs the C# helper (native/windows-helper) only while the switch
// shared.computerUse.windowsHelper is on (it ships off); both speak the same JSON-RPC protocol (docs/computer-use-platforms.md).

/** The switch that lets Windows launch its helper (shared/flagDefs.mjs). */
const WINDOWS_HELPER_FLAG = 'shared.computerUse.windowsHelper';

/** @typedef {{ supported: true } | { supported: false, reasonCode: 'computer.windows' | 'computer.platform', reason: string, startError: string }} ComputerSupport */

/** Whether the Windows helper's switch is on in this app (the flag store main resolved). */
function windowsHelperOn() {
  return require('../platform/flags.cjs').isEnabled(WINDOWS_HELPER_FLAG);
}

/**
 * Whether MoPilot's computer use has a helper on `platform`, and if not, why: Windows only with its switch on; Linux and the rest have none.
 * @param {string} platform
 * @param {boolean} [windowsHelper] the Windows switch (default: the flag as main resolved it)
 * @returns {ComputerSupport}
 */
function computerSupport(platform, windowsHelper) {
  if (platform === 'darwin') return { supported: true };
  if (platform === 'win32') {
    if (windowsHelper ?? windowsHelperOn()) return { supported: true };
    return {
      supported: false,
      reasonCode: 'computer.windows',
      reason: "MoPilot's computer use on Windows is in preview and turned off.",
      startError: 'computer use on Windows is in preview and turned off',
    };
  }
  const where = platform === 'linux' ? 'Linux' : 'this system';
  return {
    supported: false,
    reasonCode: 'computer.platform',
    reason: `MoPilot's computer use is unavailable on ${where}.`,
    startError: `computer use is unavailable on ${where}`,
  };
}

/** Throws why computer use cannot start on `platform`, when it cannot. @param {string} platform @param {boolean} [windowsHelper] */
function assertComputerSupport(platform, windowsHelper) {
  const support = computerSupport(platform, windowsHelper);
  if (!support.supported) throw new Error(support.startError);
}

module.exports = { WINDOWS_HELPER_FLAG, computerSupport, assertComputerSupport };
