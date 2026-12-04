// A mopilot://settings/connections… link waiting in this window (main sends it as the `connections-link` command, electron/platform/connectionLinks.cjs): the latest one is held until ConnectionLinks.tsx can apply it, which for a link that cold-started the app is once main has said whether Host exists.
import { useSyncExternalStore } from 'react';
import { linkCode, type ConnectionLink } from '../../shared/connectionLink.mjs';

let pending: ConnectionLink | null = null;
const listeners = new Set<() => void>();
const set = (next: ConnectionLink | null) => {
  pending = next;
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

/** The command's argument as a link; anything else (a bad message) is null. */
export function asConnectionLink(arg: unknown): ConnectionLink | null {
  const a = arg as Record<string, unknown> | null;
  if (!a || typeof a !== 'object') return null;
  if (a.kind === 'invalid') return { kind: 'invalid' };
  if (a.kind === 'tab') return a.tab === 'this-mac' || a.tab === 'other' || a.tab === 'ssh' ? { kind: 'tab', tab: a.tab } : null;
  const folder = typeof a.folder === 'string' ? a.folder : null;
  if (folder === null || typeof a.activate !== 'boolean') return null;
  const at = { folder, activate: a.activate };
  if (a.kind === 'ssh') return typeof a.destination === 'string' ? { kind: 'ssh', destination: a.destination, ...at } : null;
  if (a.kind !== 'code') return null;
  const code = linkCode(a.code);
  return code ? { kind: 'code', code, ...at } : null;
}

export function offerConnectionLink(arg: unknown) {
  const link = asConnectionLink(arg);
  if (link) set(link);
}
export const takeConnectionLink = () => set(null);
/** The link not applied yet, or null. */
export const pendingConnectionLink = () => pending;
export const useConnectionLink = () => useSyncExternalStore(subscribe, pendingConnectionLink);
