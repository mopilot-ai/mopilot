// Who is at the far end of an accepted loopback TCP connection on Linux, by the kernel's word: /proc/net/tcp names the other end's socket, and /proc/<pid>/fd who holds it. No program is run: lsof may not be installed, and one found on PATH could stand in for it (../httpMcp.cjs).
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** The tables of IPv4 and IPv6 sockets, each with 127.0.0.1 as it writes it (in the machine's byte order, little-endian on every Linux MoPilot builds for); a dual-stack client's IPv4 connection is in tcp6, mapped. */
const TABLES = [
  ['tcp', '0100007F'],
  ['tcp6', '0000000000000000FFFF00000100007F'],
];
const ESTABLISHED = '01';
/** A process that is gone, or another user's, and a descriptor closed meanwhile say nothing. */
const GONE = ['ENOENT', 'EACCES', 'EPERM', 'ESRCH', 'EINVAL', 'ENOTDIR'];

/** `read`'s answer, or `none` when it fails. @template T @param {Promise<T>} read @param {T} none @returns {Promise<T>} */
const or = (read, none) =>
  read.catch((/** @type {unknown} */ error) => {
    noteIgnored('read who holds a connection', error, GONE);
    return none;
  });

/** The inode of the established socket whose local port is `from` and remote port `to`, both on 127.0.0.1, or null. */
async function inodeOf(/** @type {string} */ root, /** @type {number} */ from, /** @type {number} */ to) {
  const port = (/** @type {number} */ n) => n.toString(16).toUpperCase().padStart(4, '0');
  for (const [table, ip] of TABLES) {
    const rows = String(await or(fs.promises.readFile(path.join(root, 'net', table), 'utf8'), ''));
    for (const row of rows.split('\n')) {
      // sl local remote state tx:rx timer:when retransmits uid timeout inode
      const c = row.trim().split(/\s+/);
      if (c[1] === `${ip}:${port(from)}` && c[2] === `${ip}:${port(to)}` && c[3] === ESTABLISHED && c[9] !== '0') return c[9];
    }
  }
  return null;
}

/**
 * The pid of the process holding the other end of `socket`, a connection main accepted on 127.0.0.1; null when no table
 * lists it or no process this user can read holds it.
 * @param {{ remotePort: number, localPort: number }} socket @param {string} [root]
 * @returns {Promise<number | null>}
 */
async function tcpOwnerLinux({ remotePort, localPort }, root = '/proc') {
  const inode = await inodeOf(root, remotePort, localPort);
  if (!inode) return null;
  const held = `socket:[${inode}]`;
  const pids = (await or(fs.promises.readdir(root), [])).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  for (const pid of pids.sort((a, b) => a - b)) {
    const fds = path.join(root, String(pid), 'fd');
    for (const fd of await or(fs.promises.readdir(fds), []))
      if ((await or(fs.promises.readlink(path.join(fds, fd)), '')) === held) return pid;
  }
  return null;
}

module.exports = { tcpOwnerLinux };
