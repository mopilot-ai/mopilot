// Antigravity's account email, best effort: agy's ACP handshake names none, but its own ACP server logs the sign-in
// ("applyAuthResult: email=…") under ~/.gemini/antigravity-cli/log. Reads only the tail of the newest few logs.
const os = require('node:os');
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const TAIL_BYTES = 256 * 1024;
const NEWEST_LOGS = 3;
const NAME = /^acp-server-.*\.log$/;
const EMAIL = /applyAuthResult: email=([^,\s]+)/g;

/** The last `bytes` of `file` as text (all of it when shorter). */
function tailOf(file, bytes = TAIL_BYTES) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** The email of the last sign-in the newest logs name, or null (no logs, none readable, none naming one). */
function readEmail({ home = os.homedir() } = {}) {
  const dir = path.join(home, '.gemini', 'antigravity-cli', 'log');
  let logs;
  try {
    logs = fs
      .readdirSync(dir)
      .filter((n) => NAME.test(n))
      .map((n) => {
        const file = path.join(dir, n);
        return { file, at: fs.statSync(file).mtimeMs };
      })
      .sort((a, b) => b.at - a.at)
      .slice(0, NEWEST_LOGS);
  } catch {
    return null;
  }
  for (const { file } of logs) {
    try {
      const all = [...tailOf(file).matchAll(EMAIL)];
      if (all.length) return all[all.length - 1][1];
    } catch (error) {
      // an unreadable log: the next one
      noteIgnored('read an Antigravity log for the account email', error);
    }
  }
  return null;
}

module.exports = { readEmail, TAIL_BYTES };
