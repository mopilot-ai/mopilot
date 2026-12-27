// What a test adds to the environment of a script it starts in plain Node, so what the script prints does not depend on the machine.

/** Electron's npm package downloads its binary the first time plain Node loads it, and prints that it does: told where the binary is, it does neither. */
export const NO_ELECTRON_DOWNLOAD = { ELECTRON_OVERRIDE_DIST_PATH: '/nonexistent' };
