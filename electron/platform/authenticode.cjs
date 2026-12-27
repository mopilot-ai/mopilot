// Whether a Windows program is signed, and by whom: its Authenticode signature, read by Windows' own PowerShell, for an update's installer (electron/updates/windowsInstaller.cjs) and the browser that started the Chrome extension's native host (electron/capabilities/browser/chromeHostWindows.cjs).
const { proc } = require('./ports/proc.cjs');
const { system32 } = require('./windowsTools.cjs');

const POWERSHELL = 'powershell.exe';
const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

/** PowerShell's single-quoted literal of a path. */
const quoted = (value) => `'${String(value).replaceAll("'", "''")}'`;

/**
 * This process's environment without where PowerShell finds its modules: a newer PowerShell that started MoPilot leaves its own there,
 * and Windows' fails to load the signature command from those.
 */
const environment = (env = process.env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== 'PSMODULEPATH'));

/**
 * Each file's Authenticode status and signer subject, in order.
 * @param {string[]} files @param {{ run?: typeof proc.execFile, what?: string, timeout?: number }} [o] what: whose signature it is, as an error says it
 * @returns {Promise<{ status: string, subject: string }[]>}
 */
function authenticode(files, { run = proc.execFile, what = "the update's", timeout = 60_000 } = {}) {
  const script = files
    .map((file) => `$s = Get-AuthenticodeSignature -LiteralPath ${quoted(file)}; "$($s.Status)|$($s.SignerCertificate.Subject)"`)
    .join('; ');
  const options = { timeout, windowsHide: true, env: environment() };
  return new Promise((resolve, reject) =>
    run(system32(['WindowsPowerShell', 'v1.0', POWERSHELL]), [...PS_FLAGS, '-Command', script], options, (error, out) => {
      if (error) return reject(new Error(`Could not read ${what} signature: ${error.message}`));
      const lines = String(out).trim().split(/\r?\n/);
      if (lines.length !== files.length || lines.some((line) => !line.includes('|')))
        return reject(new Error(`Could not read ${what} signature.`));
      resolve(
        lines.map((line) => {
          const at = line.indexOf('|');
          return { status: line.slice(0, at), subject: line.slice(at + 1).trim() };
        }),
      );
    }),
  );
}

module.exports = { authenticode, POWERSHELL, PS_FLAGS };
