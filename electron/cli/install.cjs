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

/** The endpoint file a launcher names (either launcher's own line), else null. @param {string} text */
function launcherEndpoint(text) {
  const sh = /^MOPILOT_CLI_ENDPOINT='((?:[^']|'\\'')*)'$/m.exec(text);
  if (sh) return sh[1].replaceAll("'\\''", "'");
  const cmd = /^set "MOPILOT_CLI_ENDPOINT=(.*)"\r?$/m.exec(text);
  return cmd ? cmd[1] : null;
}

/** The name an edition's data folder gives it: the folder that holds its `cli` folder. @param {string} endpoint */
const editionOf = (endpoint) => endpoint.split(/[\\/]/).filter(Boolean).at(-3) ?? 'another MoPilot';

/**
 * @typedef {object} InstallOptions
 * @property {NodeJS.Platform} [platform]
 * @property {string} [home]
 * @property {NodeJS.ProcessEnv} [env] the environment PATH is read from (the login shell's on macOS and Linux)
 * @property {string} appRoot the app's root (app.getAppPath(): app.asar in a packaged app, the checkout otherwise)
 * @property {string} userData
 * @property {(name: string) => string | null} [which] finds a command on the login PATH
 * @property {(file: string, args: string[], o: { env: NodeJS.ProcessEnv }) => Promise<unknown>} [run] runs PowerShell (Windows)
 * @property {Pick<typeof fs, 'existsSync' | 'readFileSync' | 'writeFileSync' | 'mkdirSync' | 'chmodSync' | 'rmSync' | 'renameSync' | 'lstatSync'>} [files]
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

  /**
   * What is at the launcher's path: nothing, this app's launcher (`mine`), another MoPilot edition's (`other`, with its
   * name: its own data folder), a program's that isn't MoPilot's (`foreign`), or a link (`link`: never written through).
   * @returns {{ kind: 'none' | 'mine' | 'foreign' | 'link' } | { kind: 'other', name: string }}
   */
  const inspect = () => {
    try {
      if (files.lstatSync(at.launcher).isSymbolicLink()) return { kind: 'link' };
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return { kind: 'none' };
      return { kind: 'foreign' };
    }
    let text;
    try {
      text = String(files.readFileSync(at.launcher, 'utf8'));
    } catch {
      return { kind: 'foreign' };
    }
    if (!text.includes(MARK)) return { kind: 'foreign' };
    const named = launcherEndpoint(text);
    // a launcher that names no endpoint, or this one's, is this app's to replace; another edition's is not
    return named && named !== at.endpoint ? { kind: 'other', name: editionOf(named) } : { kind: 'mine' };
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

  /** Whether this app's launcher or the copied client differs from what Install would write now (an older build's, or edited). */
  const outdated = () => {
    try {
      if (String(files.readFileSync(at.launcher, 'utf8')) !== launcherText(platform, at)) return true;
      return FILES.some(
        (f) => !files.readFileSync(p.join(at.lib, ...f.split('/'))).equals(files.readFileSync(path.join(o.appRoot, ...f.split('/')))),
      );
    } catch {
      // a file that cannot be read is not the one Install would write
      return true;
    }
  };

  const status = () => {
    const found = inspect();
    const installed = found.kind === 'mine' && files.existsSync(at.script);
    return {
      installed,
      // the launcher is ours, but not what this build writes: only then is Reinstall offered beside Remove
      outdated: installed && outdated(),
      // another program's `mopilot` is there (or a link): Install would not replace it
      conflict: found.kind === 'foreign' || found.kind === 'link',
      link: found.kind === 'link',
      // another MoPilot edition's launcher is there: Install says whose, and leaves it
      other: found.kind === 'other' ? found.name : null,
      path: at.launcher,
      binDir: at.binDir,
      onPath: onPath(),
      node: o.which?.('node') ?? null,
    };
  };

  /** @param {string} dir */
  const gone = (dir) => files.rmSync(dir, { recursive: true, force: true });

  return {
    paths: at,
    status,
    /**
     * Copies the client out of the app and writes the launcher, each whole or not at all: the files go to a temporary place
     * and are renamed in, and a failure puts back what was there (nothing, when nothing was). Refuses a `mopilot` that isn't
     * this app's, another edition's, and a link.
     */
    async install() {
      const found = inspect();
      if (found.kind === 'link')
        throw new Error(`${at.launcher} is a link, so MoPilot won't write through it. Remove the link, then install again.`);
      if (found.kind === 'foreign')
        throw new Error(`${at.launcher} is another program's mopilot command. Remove it first, then install again.`);
      if (found.kind === 'other')
        throw new Error(`The mopilot command there belongs to ${found.name}. Remove it in that app first, then install here.`);
      const launcher = launcherText(platform, at);
      const hadLib = files.existsSync(at.lib);
      const hadLauncher = found.kind === 'mine';
      const stage = `${at.lib}.${process.pid}.new`;
      const aside = `${at.lib}.${process.pid}.old`;
      const staged = `${at.launcher}.${process.pid}.tmp`;
      let moved = false;
      try {
        gone(stage);
        for (const f of FILES) {
          const to = p.join(stage, ...f.split('/'));
          files.mkdirSync(p.dirname(to), { recursive: true });
          files.writeFileSync(to, files.readFileSync(path.join(o.appRoot, ...f.split('/'))));
        }
        files.mkdirSync(at.binDir, { recursive: true });
        gone(staged);
        files.writeFileSync(staged, launcher, { mode: 0o755 });
        if (platform !== 'win32') files.chmodSync(staged, 0o755);
        // the old copy is renamed aside, not deleted: it goes back when the new one does not get in place
        gone(aside);
        if (hadLib) files.renameSync(at.lib, aside), (moved = true);
        files.renameSync(stage, at.lib);
        files.renameSync(staged, at.launcher);
        await editPath(false);
      } catch (error) {
        gone(stage);
        gone(staged);
        // what this attempt made new goes again, and what it moved aside comes back: a half-installed command would answer with an error nobody can place
        if (!hadLauncher) files.rmSync(at.launcher, { force: true });
        if (moved) gone(at.lib), files.renameSync(aside, at.lib);
        else if (!hadLib) gone(at.lib);
        throw error;
      }
      gone(aside);
      return { ...status(), ...(platform === 'win32' ? { onPath: true, restartTerminal: !onPath() } : {}) };
    },
    /** Takes the command off: its launcher (when it is this app's), the copied client and, on Windows, the Path entry. */
    async uninstall() {
      const found = inspect();
      if (found.kind === 'mine') files.rmSync(at.launcher, { force: true });
      gone(at.lib);
      // the Path keeps its entry while another edition's or program's launcher still lives in that folder
      if (found.kind === 'mine' || found.kind === 'none') await editPath(true);
      return status();
    },
  };
}

module.exports = { cliInstaller, cliPaths, launcherText, launcherEndpoint, editionOf, MARK, FILES, PATH_SCRIPT };
