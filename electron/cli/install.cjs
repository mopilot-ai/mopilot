// Settings → General → Command line tool: puts a `mopilot` command on the user's PATH, takes it off again, and says where it is.
//
// The command is the portable client (host/bin/mopilot.mjs and host/src/appCli.mjs), copied out of the app into
// `<userData>/cli/lib` and run by the user's Node (22 or later): the packaged app can't stand in for node (the RunAsNode
// fuse is off). A small launcher names this install's endpoint file, so the command finds this app and no other:
// `~/.local/bin/mopilot` on macOS and Linux, `%LOCALAPPDATA%\MoPilot\bin\mopilot.cmd` on Windows, whose folder is added
// to the user's own Path. Nothing needs an administrator, and a `mopilot` this app did not write is never replaced.
const { fs } = require('../platform/ports/fs.cjs');
const os = require('node:os');
const path = require('node:path');

/** The line each launcher carries: what makes it this app's to replace or remove. */
const MARK = 'Installed by MoPilot (Settings > General > Command line tool).';
/** The client's files, relative to the app's root and to the copy's root; edition.json names the app's data folder. */
const FILES = ['host/bin/mopilot.mjs', 'host/src/appCli.mjs', 'shared/edition.json'];
/** What a path must not hold to be written into a launcher as it is. */
const UNSAFE = { win32: /["%!\r\n^&|<>]/, posix: /[\r\n]/ };

/**
 * The PowerShell that adds `$env:MOPILOT_CLI_BIN` to the user's Path, or takes it out with `$env:MOPILOT_CLI_REMOVE = '1'`
 * (the folder goes in an environment variable, never into the script's text).
 */
const PATH_SCRIPT = [
  '$d = $env:MOPILOT_CLI_BIN',
  "$p = [Environment]::GetEnvironmentVariable('Path', 'User')",
  "$parts = @(); if ($p) { $parts = @($p -split ';' | Where-Object { $_ -ne '' }) }",
  "if ($env:MOPILOT_CLI_REMOVE -eq '1') { if ($parts -notcontains $d) { exit 0 }; $parts = @($parts | Where-Object { $_ -ne $d }) } elseif ($parts -contains $d) { exit 0 } else { $parts += $d }",
  "[Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')",
].join('\n');

/** A string as one single-quoted sh word. */
const shQuote = (/** @type {string} */ s) => `'${s.replaceAll("'", "'\\''")}'`;

/**
 * @typedef {object} InstallOptions
 * @property {NodeJS.Platform} [platform]
 * @property {string} [home]
 * @property {NodeJS.ProcessEnv} [env] the environment PATH is read from (the login shell's on macOS and Linux)
 * @property {string} appRoot the app's root (app.getAppPath(): app.asar in a packaged app, the checkout otherwise)
 * @property {string} userData
 * @property {(name: string) => string | null} [which] finds a command on the login PATH
 * @property {(file: string, args: string[], o: { env: NodeJS.ProcessEnv }) => Promise<unknown>} [run] runs PowerShell (Windows)
 * @property {Pick<typeof fs, 'existsSync' | 'readFileSync' | 'writeFileSync' | 'mkdirSync' | 'chmodSync' | 'rmSync'>} [files]
 */

/** Where the command's pieces go on this machine. @param {InstallOptions} o */
function cliPaths({ platform = process.platform, home = os.homedir(), env = process.env, userData }) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const lib = p.join(userData, 'cli', 'lib');
  const binDir =
    platform === 'win32' ? p.join(env.LOCALAPPDATA || p.join(home, 'AppData', 'Local'), 'MoPilot', 'bin') : p.join(home, '.local', 'bin');
  return {
    lib,
    script: p.join(lib, 'host', 'bin', 'mopilot.mjs'),
    binDir,
    launcher: p.join(binDir, platform === 'win32' ? 'mopilot.cmd' : 'mopilot'),
    endpoint: p.join(userData, 'cli', 'endpoint.json'),
  };
}

/** The launcher's text: it names this install's endpoint and runs the client under the user's Node. */
function launcherText(/** @type {NodeJS.Platform} */ platform, /** @type {{ script: string, endpoint: string }} */ { script, endpoint }) {
  const unsafe = platform === 'win32' ? UNSAFE.win32 : UNSAFE.posix;
  for (const s of [script, endpoint])
    if (unsafe.test(s)) throw new Error(`MoPilot's data folder has a character the launcher can't hold: ${s}`);
  if (platform === 'win32')
    return [
      '@echo off',
      `rem mopilot: ${MARK}`,
      'setlocal',
      `set "MOPILOT_CLI_ENDPOINT=${endpoint}"`,
      `node "${script}" %*`,
      'exit /b %ERRORLEVEL%',
      '',
    ].join('\r\n');
  return [
    '#!/bin/sh',
    `# mopilot: ${MARK}`,
    `MOPILOT_CLI_ENDPOINT=${shQuote(endpoint)}`,
    'export MOPILOT_CLI_ENDPOINT',
    `exec node ${shQuote(script)} "$@"`,
    '',
  ].join('\n');
}

/** @param {InstallOptions} o */
function cliInstaller(o) {
  const platform = o.platform ?? process.platform;
  const env = o.env ?? process.env;
  const files = o.files ?? fs;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const at = cliPaths({ ...o, platform, env });

  /** Whether the launcher there is this app's (null: there is none). */
  const ours = () => {
    if (!files.existsSync(at.launcher)) return null;
    try {
      return String(files.readFileSync(at.launcher, 'utf8')).includes(MARK);
    } catch {
      return false;
    }
  };
  const onPath = () => {
    const same = (/** @type {string} */ a) => (platform === 'win32' ? a.toLowerCase() === at.binDir.toLowerCase() : a === at.binDir);
    return String(env.PATH ?? env.Path ?? '')
      .split(platform === 'win32' ? ';' : ':')
      .some((d) => same(d.replace(/[\\/]+$/, '')));
  };
  /** The user's Path with the folder added or taken out (Windows only: elsewhere the shell's profile is the user's own). */
  const editPath = async (/** @type {boolean} */ remove) => {
    if (platform !== 'win32' || !o.run) return;
    await o.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PATH_SCRIPT], {
      env: { ...env, MOPILOT_CLI_BIN: at.binDir, MOPILOT_CLI_REMOVE: remove ? '1' : '0' },
    });
  };

  const status = () => {
    const mine = ours();
    return {
      installed: mine === true && files.existsSync(at.script),
      // another program's `mopilot` is there: Install would not replace it
      conflict: mine === false,
      path: at.launcher,
      binDir: at.binDir,
      onPath: onPath(),
      node: o.which?.('node') ?? null,
    };
  };

  return {
    paths: at,
    status,
    /** Copies the client out of the app and writes the launcher; refuses to replace a `mopilot` that isn't this app's. */
    async install() {
      if (ours() === false) throw new Error(`${at.launcher} is another program's mopilot command. Remove it first, then install again.`);
      const launcher = launcherText(platform, at);
      for (const f of FILES) {
        const to = p.join(at.lib, ...f.split('/'));
        files.mkdirSync(p.dirname(to), { recursive: true });
        files.writeFileSync(to, files.readFileSync(path.join(o.appRoot, ...f.split('/'))));
      }
      files.mkdirSync(at.binDir, { recursive: true });
      files.writeFileSync(at.launcher, launcher, { mode: 0o755 });
      if (platform !== 'win32') files.chmodSync(at.launcher, 0o755);
      await editPath(false);
      return { ...status(), ...(platform === 'win32' ? { onPath: true, restartTerminal: !onPath() } : {}) };
    },
    /** Takes the command off: its launcher (when it is this app's), the copied client and, on Windows, the Path entry. */
    async uninstall() {
      if (ours() === true) files.rmSync(at.launcher, { force: true });
      files.rmSync(at.lib, { recursive: true, force: true });
      await editPath(true);
      return status();
    },
  };
}

module.exports = { cliInstaller, cliPaths, launcherText, MARK, FILES, PATH_SCRIPT };
