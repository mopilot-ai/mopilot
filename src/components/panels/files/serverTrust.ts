// Which language servers the user let start for which folders: a server may run the project's own code (its TypeScript, its build scripts, its Gemfile), so none starts in a folder until the user says so, and that is kept on this device.

import { noteIgnored } from '../../../lib/ignored';

const KEY = 'mopilot.languageServerTrust.v1';

/** Trust given in this window, kept even when storage can't hold it. */
const given = new Set<string>();
/** Editors waiting on an answer: a Start in one tab starts the folder's other tabs too. */
const listeners = new Set<() => void>();

/** Calls `cb` whenever the user lets a server start somewhere; returns the unsubscribe. */
export function onServerTrusted(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

const keyOf = (root: string, server: string) => JSON.stringify([root, server]);

function read(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    // unreadable trust is none: the user is asked again
    return new Set();
  }
}

/** Whether the user let `server` (its catalog id) start in `root`. */
export const isServerTrusted = (root: string, server: string) => given.has(keyOf(root, server)) || read().has(keyOf(root, server));

/** The user lets `server` start in `root` from now on. */
export function trustServer(root: string, server: string) {
  given.add(keyOf(root, server));
  const all = read();
  all.add(keyOf(root, server));
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify([...all]));
  } catch (error) {
    // storage full or gone: trusted for this window only, asked again after a restart
    noteIgnored('keep which language servers may start', error);
  }
  for (const cb of [...listeners]) cb();
}

/** Forgets every answer (tests). */
export function resetServerTrust() {
  given.clear();
  globalThis.localStorage?.removeItem(KEY);
}
