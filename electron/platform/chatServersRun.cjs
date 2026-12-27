// The process runs behind shared/chatServersRead.mjs (the Mac app and the Host): each program gets LOOK_TIMEOUT_MS, then it is given up.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const { statSync } = require('node:fs');
const { LOOK_TIMEOUT_MS, systemReads } = require('../../shared/chatServersRead.mjs');
const { coreCall } = require('./core.cjs');
const { identityTable, processStart } = require('./processIdentity.cjs');

/** Its stdout, in UTF-8 (under the C locale lsof escapes a folder's non-English name); lsof's "nothing matched" (exit 1) is an empty answer, a timeout is a failure. */
const runBounded = (file, args, exec = execFile, timeout = LOOK_TIMEOUT_MS) =>
  new Promise((resolve, reject) => {
    exec(
      file,
      args,
      { timeout, killSignal: 'SIGKILL', maxBuffer: 8 << 20, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } },
      (error, stdout) => (error && error.code !== 1 ? reject(error) : resolve(String(stdout))),
    );
  });

/** Whether the words of a command line together name a file (a path with spaces). */
const isFile = (file) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

const localReads = () =>
  systemReads({
    platform: process.platform,
    identities: () => identityTable(),
    commands: () => coreCall('proc.commands'),
    started: (pid) => processStart(pid),
    run: runBounded,
    files: fs,
    isFile,
  });

module.exports = { runBounded, localReads };
