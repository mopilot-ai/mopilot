// The launch config main writes for the Linux helper (socket, token, main's pid, extra deny ids): checked to be the
// user's own private file in a private folder, read once, then deleted.
import { lstatSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

/** Linux's limit on a unix socket path (sun_path), less its final zero byte. */
const MAX_SOCKET_PATH = 107;

/** Throws unless `file` is this user's, of the kind wanted, and closed to everyone else. */
function assertPrivate(file, uid, kind) {
  const stat = lstatSync(file);
  if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) throw new Error(`${file} is not a ${kind}`);
  if (stat.uid !== uid) throw new Error(`${file} belongs to another user`);
  if (stat.mode & 0o077) throw new Error(`${file} is open to other users`);
}

/**
 * @param {string} file @param {number} uid this process's user
 * @returns {{ socket: string, token: string, mainPid: number, denyBundleIds: string[] }}
 */
export function loadLaunchConfig(file, uid) {
  const dir = path.dirname(file);
  assertPrivate(dir, uid, 'folder');
  assertPrivate(file, uid, 'file');
  const text = readFileSync(file, 'utf8');
  // the token is never left on disk or put in argv
  rmSync(file, { force: true });
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    throw new Error('launch config is not JSON');
  }
  const { socket, token, mainPid, denyBundleIds = [] } = config ?? {};
  if (typeof socket !== 'string' || !path.isAbsolute(socket) || path.dirname(socket) !== dir)
    throw new Error('socket must be in the launch folder');
  if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) throw new Error('socket path too long');
  if (typeof token !== 'string' || token.length < 32) throw new Error('token too short');
  if (!Number.isInteger(mainPid) || mainPid <= 1) throw new Error('bad main pid');
  if (!Array.isArray(denyBundleIds) || !denyBundleIds.every((id) => typeof id === 'string')) throw new Error('bad deny list');
  return { socket, token, mainPid, denyBundleIds };
}
