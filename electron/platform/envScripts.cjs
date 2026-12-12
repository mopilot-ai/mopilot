// A project's environment scripts: running a setup or cleanup script through a pty.
const pty = require('./pty.cjs');

const SCRIPT_TIMEOUT_MS = 15 * 60_000;
const OUTPUT_TAIL = 4000;

/** While a script runs, its window hears the output this often at most. */
const OUTPUT_EVERY_MS = 200;

/** Run a setup or cleanup script in the user's login shell through a pty; resolves with its exit code and output tail. */
function runScript(cwd, script, opts = {}) {
  return new Promise((resolve) => {
    const id = `script:${Date.now().toString(36)}:${Math.random().toString(16).slice(2, 8)}`;
    let out = '';
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    // Windows: the script is PowerShell (environment.toml's win32 entry, else the shared one)
    const command =
      process.platform === 'win32'
        ? ['powershell.exe', '-NoLogo', '-NoProfile', '-Command', String(script)]
        : [pty.loginShell(), '-lc', String(script)];
    try {
      pty.spawn(
        id,
        { command, cwd, cols: 200, rows: 50, selfAnswer: true },
        {
          onData: (d) => {
            out = (out + d).slice(-OUTPUT_TAIL);
            opts.onOutput?.(out);
          },
          onExit: ({ exitCode, signal, killed }) => {
            clearTimeout(timer);
            // a script a signal ended did not succeed, whatever exit code came with it (128 + the signal, as a shell says)
            resolve({ exitCode: killed ? 124 : exitCode || (signal ? 128 + signal : 0), output: out });
          },
        },
      );
    } catch (err) {
      return resolve({ exitCode: 127, output: String((err && err.message) || err) });
    }
    timer = setTimeout(() => pty.kill(id), opts.timeoutMs ?? SCRIPT_TIMEOUT_MS);
  });
}

/** The output so far, sent to the window that asked, so a long setup shows what it is doing. */
function outputTo(sender, cwd, now = Date.now) {
  let last = -Infinity;
  return (output) => {
    if (!sender || sender.isDestroyed() || now() - last < OUTPUT_EVERY_MS) return;
    last = now();
    sender.send('env:scriptOutput', { cwd, output });
  };
}

function register(ipcMain) {
  ipcMain.handle('env:runScript', (e, cwd, script) => runScript(cwd, script, { onOutput: outputTo(e?.sender, cwd) }));
}

module.exports = { register, runScript, outputTo, OUTPUT_EVERY_MS };
