// The sessions people started outside MoPilot on each machine, as this window draws them (flag `hosts.nativeSessions`; main: electron/host/nativeSessions.cjs): one read and one subscription shared by every part of the window, and the machines whose group the window shows, told to main so it asks only their Hosts. Off, or without Host access, nothing is asked and nothing is drawn.
import { useEffect, useSyncExternalStore } from 'react';
import './native/hostNative';
import type { NativeIndex, NativeNote } from './native/hostNative';
import { native } from './native';
import { ignoring } from './ignored';
import { createLatestLoader } from './latestLoader';
import { useHostAccess } from './host';
import { useWindowVisible } from './windowVisible';
import { parseChatIndex } from './hostChatIndex';

export type NativeIndexes = ReadonlyMap<string, NativeIndex>;

/** The agent a native row's id names (`native:<claude|codex>:<id>`, shared/host/nativeChats.mjs), or null for any other id. */
export const nativeFamily = (chatId: string): 'claude' | 'codex' | null =>
  (/^native:(claude|codex):./.exec(chatId)?.[1] as 'claude' | 'codex' | null) ?? null;
const EMPTY: NativeIndexes = new Map();
let current: NativeIndexes = EMPTY;
let refs = 0;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

/** What main sent, or null when it is not an index: a machine's rows as a chat index has them, only native ids, and its Host's notes. */
export function parseNativeIndex(v: unknown): NativeIndex[] | null {
  const parsed = parseChatIndex(v);
  if (!parsed) return null;
  return parsed.map((e, i) => {
    const notes = (v as { notes?: unknown }[])[i].notes;
    const kept = (Array.isArray(notes) ? notes : []).filter(
      (n): n is NativeNote => !!n && typeof n.words === 'string' && !!n.words && typeof n.family === 'string',
    );
    return { ...e, rows: e.rows.filter((r) => r.chatId.startsWith('native:')), ...(kept.length ? { notes: kept } : {}) };
  });
}

const publish = (next: NativeIndex[]) => {
  current = new Map(next.map((e) => [e.machineId, e]));
  for (const l of listeners) l();
};

function follow() {
  const h = native.hostNative;
  const loader = createLatestLoader(
    async () => parseNativeIndex(await h.list()),
    (next) => next && publish(next),
    ignoring('read the sessions started outside MoPilot'),
  );
  const off = h.onChanged((next) => {
    const parsed = parseNativeIndex(next);
    if (parsed) loader.push(parsed);
  });
  void loader.load();
  stop = () => {
    loader.stop();
    off();
    publish([]);
  };
}

function acquire() {
  if (refs++ === 0) follow();
  return () => {
    if (--refs === 0) {
      stop?.();
      stop = null;
    }
  };
}

// the flag as useFlag reads it (./flags.ts), but a bridge without flags (an older preload) is the flag off
const flagOn = () => native.flags?.isEnabled?.('hosts.nativeSessions') === true;
const followFlags = (cb: () => void) => native.flags?.onChanged?.(cb) ?? (() => undefined);

/** Whether native sessions are shown in this window at all: the flag, Host access and a bridge that has them. */
export function useNativeSessionsOn(): boolean {
  const flag = useSyncExternalStore(followFlags, flagOn);
  const allowed = useHostAccess();
  return flag && allowed && !!native.hostNative;
}

/** Every machine's native rows; empty while they are not shown. */
export function useNativeIndex(): NativeIndexes {
  const on = useNativeSessionsOn();
  useEffect(() => (on ? acquire() : undefined), [on]);
  const value = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    () => current,
  );
  return on ? value : EMPTY;
}

const tellShown = (ids: string[]) => void native.hostNative.shown(ids).catch(ignoring('say which machines show their sessions'));

/**
 * Tells main which machines' groups this window shows: `machineIds` while the window is visible and the sidebar shows
 * them, none otherwise (hidden, folded, the flag off, or the view gone). Main asks only those machines' Hosts.
 */
export function useNativeShown(machineIds: readonly string[], sidebarShown: boolean): void {
  const on = useNativeSessionsOn();
  const visible = useWindowVisible();
  const key = on && visible && sidebarShown ? [...machineIds].sort().join('\n') : '';
  // a change sends the new set at once: an empty one between would stop and start every machine's watch
  useEffect(() => {
    if (on) tellShown(key ? key.split('\n') : []);
  }, [on, key]);
  // none only when the view goes or the flag turns off
  useEffect(() => (on ? () => tellShown([]) : undefined), [on]);
}
