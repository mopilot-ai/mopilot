// Which systems MoPilot's computer use runs on, and what every other one says instead: the one place a system's support is decided.
// macOS runs the Swift helper (native/helper); Windows runs the C# helper (native/windows-helper) and Linux the
// observe-only Node helper (native/linux-helper), each only while its switch is on (both ship off); all speak the same
// JSON-RPC protocol (docs/computer-use-platforms.md).

/** The switch that lets Windows launch its helper (shared/flagDefs.mjs). */
const WINDOWS_HELPER_FLAG = 'shared.computerUse.windowsHelper';

/** The switch that lets Linux launch its observe-only helper (shared/flagDefs.mjs). */
const LINUX_HELPER_FLAG = 'shared.computerUse.linuxHelper';
/**
 * The only desktop tools the Linux helper can serve: it lists running apps and their windows. It has no frontmost app,
 * displays, screenshots or input, so every other computer_* and desktop_* tool is hidden (visibility.cjs).
 */
const LINUX_TOOLS = Object.freeze(
  new Set(['desktop_request_access', 'desktop_list_granted_applications', 'desktop_app_list_windows', 'desktop_app_release']),
);
const LINUX_LIMITS =
  "MoPilot's computer use on Linux is a preview that can only list running apps and their windows: it can't see the screen, click or type.";

/** @typedef {{ supported: true, limits?: string } | { supported: false, reasonCode: 'computer.windows' | 'computer.platform', reason: string, startError: string }} ComputerSupport */

/** Whether a helper's switch is on in this app (the flag store main resolved). @param {string} key */
function switchOn(key) {
  return require('../platform/flags.cjs').isEnabled(key);
}

/**
 * Whether MoPilot's computer use has a helper on `platform`, and if not, why: Windows and Linux only with their switch
 * on (Linux's with `limits`: all it can do); the rest have none.
 * @param {string} platform
 * @param {boolean} [windowsHelper] the Windows switch (default: the flag as main resolved it)
 * @param {boolean} [linuxHelper] the Linux switch (default: the flag as main resolved it)
 * @returns {ComputerSupport}
 */
function computerSupport(platform, windowsHelper, linuxHelper) {
  if (platform === 'darwin') return { supported: true };
  if (platform === 'linux' && (linuxHelper ?? switchOn(LINUX_HELPER_FLAG))) return { supported: true, limits: LINUX_LIMITS };
  if (platform === 'win32') {
    if (windowsHelper ?? switchOn(WINDOWS_HELPER_FLAG)) return { supported: true };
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

/** Throws why computer use cannot start on `platform`, when it cannot. @param {string} platform @param {boolean} [windowsHelper] @param {boolean} [linuxHelper] */
function assertComputerSupport(platform, windowsHelper, linuxHelper) {
  const support = computerSupport(platform, windowsHelper, linuxHelper);
  if (!support.supported) throw new Error(support.startError);
}

/** What computer use on `platform` is limited to, or null where it is whole (or absent). @param {string} platform @param {boolean} [linuxHelper] */
function computerLimits(platform, linuxHelper) {
  const support = computerSupport(platform, undefined, linuxHelper);
  return support.supported ? (support.limits ?? null) : null;
}

/**
 * All a live helper actually in use is limited to, as ToolVisibility reads it (electron/app/agentTools.cjs): judged
 * on the helper itself, never guessed from the switch and this system's platform alone. Null before any helper is
 * known, for a helper not on Linux, and for one already connected to a listening helper (`connectTo`: the e2e fake,
 * and a checkout's `SAGE_CU_FAKE_HELPER`) — that helper is judged on what it reports, not on this platform's rule.
 * @param {{ platform?: string, connectTo?: string | null } | null | undefined} helper
 * @param {boolean} [linuxHelper] the Linux switch (default: the flag as main resolved it; tests only)
 */
function helperLimits(helper, linuxHelper) {
  return helper && !helper.connectTo ? computerLimits(helper.platform ?? '', linuxHelper) : null;
}

module.exports = {
  WINDOWS_HELPER_FLAG,
  LINUX_HELPER_FLAG,
  LINUX_TOOLS,
  computerSupport,
  assertComputerSupport,
  computerLimits,
  helperLimits,
};
