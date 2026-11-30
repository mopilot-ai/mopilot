// The Windows computer-use helper in a Windows package: the release's core-win job publishes it (self-contained, one
// compressed exe: no .NET needed on the PC) into build/vendor/win32-<arch>/computer-use, scripts/package.mjs ships that
// folder as resources/computer-use (where electron/capabilities/computerLaunch.cjs looks), and scripts/package-win.mjs
// signs its exe and libraries with the app's signer. docs/computer-use-platforms.md.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const HELPER_EXE = 'MoPilotComputerUse.exe';
/** The folder name in the package's resources (computerLaunch.cjs windowsHelperPath). */
export const HELPER_RESOURCE = 'computer-use';

/** Where the release puts the published helper for `arch`. @param {string} arch @param {string} [root] */
export function helperVendorDir(arch, root = '.') {
  return path.resolve(root, 'build', 'vendor', `win32-${arch}`, HELPER_RESOURCE);
}

/**
 * The extra resources a package carries for the helper: its published folder on Windows when there is one. A package
 * without it still builds (computer use on Windows ships switched off), and says so.
 * @param {{ platform: string, arch: string, root?: string, exists?: (p: string) => boolean, log?: (s: string) => void }} o
 * @returns {string[]}
 */
export function helperResources({ platform, arch, root = '.', exists = existsSync, log = console.log }) {
  if (platform !== 'win32') return [];
  const dir = helperVendorDir(arch, root);
  if (exists(path.join(dir, HELPER_EXE))) {
    log(`Windows computer-use helper ${dir}`);
    return [dir];
  }
  log(`The package carries no Windows computer-use helper: none was published in ${dir}.`);
  return [];
}

/**
 * The helper's files in a packaged app folder that are signed like the app (its exe and its libraries); none when the
 * package carries no helper.
 * @param {string} appDir @param {{ exists?: (p: string) => boolean, list?: (d: string) => string[] }} [deps]
 */
export function helperFilesToSign(appDir, { exists = existsSync, list = (d) => readdirSync(d) } = {}) {
  const dir = path.join(appDir, 'resources', HELPER_RESOURCE);
  if (!exists(dir)) return [];
  return list(dir)
    .filter((f) => /\.(exe|dll)$/i.test(f))
    .sort()
    .map((f) => path.join(dir, f));
}
