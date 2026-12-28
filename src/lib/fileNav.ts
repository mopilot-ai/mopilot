// Where code navigation has been, kept for the window per folder: the places back and forward, the one place a jump is on its way to, and the open list of results.

import { useSyncExternalStore } from 'react';
import type { NavResult } from './codeNav';

export type Place = { path: string; line: number; column: number; word?: string };
export type FolderNav = {
  back: Place[];
  forward: Place[];
  /** where the next editor of that file puts its caret */
  pending: (Place & { seq: number; until: number }) | null;
  list: NavResult | null;
};

export const NAV_FOLDERS_MAX = 50;
export const NAV_PLACES_MAX = 50;
/** Jumps this close in one file are one place. */
export const NAV_MERGE_LINES = 8;
export const NAV_PENDING_MS = 10_000;

/** The keys of code navigation on a Mac, and elsewhere: what the menu and buttons say, and ⌘ or Ctrl for a click. */
export const navKeys = (mac: boolean) =>
  mac
    ? ({ references: '⇧F12', outline: '⌃⇧O', click: 'metaKey' } as const)
    : ({ references: 'Shift+F12', outline: 'Ctrl+Shift+O', click: 'ctrlKey' } as const);

type Key = { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean };

/** ⌃- and ⌃⇧- on a Mac, Alt+Left and Alt+Right elsewhere: back or forward, else null. */
export function walkKey(e: Key, mac: boolean): 'back' | 'forward' | null {
  if (e.metaKey) return null;
  if (mac) return e.ctrlKey && !e.altKey && e.code === 'Minus' ? (e.shiftKey ? 'forward' : 'back') : null;
  if (!e.altKey || e.ctrlKey || e.shiftKey) return null;
  return e.key === 'ArrowLeft' ? 'back' : e.key === 'ArrowRight' ? 'forward' : null;
}

const EMPTY: FolderNav = { back: [], forward: [], pending: null, list: null };
const folders = new Map<string, FolderNav>();
const listeners = new Set<() => void>();
const stepping = new Map<string, Promise<unknown>>();
let seq = 0;

export const folderNav = (cwd: string): FolderNav => folders.get(cwd) ?? EMPTY;

function write(cwd: string, patch: Partial<FolderNav>) {
  const next = { ...folderNav(cwd), ...patch };
  folders.delete(cwd);
  folders.set(cwd, next);
  while (folders.size > NAV_FOLDERS_MAX) folders.delete(folders.keys().next().value!);
  for (const listener of [...listeners]) listener();
}

const near = (a: Place, b: Place) => a.path === b.path && Math.abs(a.line - b.line) <= NAV_MERGE_LINES;
const push = (places: Place[], place: Place) =>
  [...(places.length && near(places.at(-1)!, place) ? places.slice(0, -1) : places), place].slice(-NAV_PLACES_MAX);

/** Note a jump from `from` to `to`. */
export function recordJump(cwd: string, from: Place, to: Place) {
  if (near(from, to)) return;
  write(cwd, { back: push(folderNav(cwd).back, from), forward: [] });
}

/** Have the editor of `place`'s file move there once it shows it. */
export function setPending(cwd: string, place: Place) {
  write(cwd, { pending: { ...place, seq: ++seq, until: Date.now() + NAV_PENDING_MS } });
}

/** The place on its way to `path`, once: used, it is gone. */
export function takePending(cwd: string, path: string): Place | null {
  const pending = folderNav(cwd).pending;
  if (pending?.path !== path) return null;
  write(cwd, { pending: null });
  return Date.now() <= pending.until ? pending : null;
}

async function move(cwd: string, direction: 'back' | 'forward', here: Place, exists: (path: string) => Promise<boolean>) {
  // a step not yet shown is where the person already is
  const pending = folderNav(cwd).pending;
  const from = pending && Date.now() <= pending.until ? pending : here;
  const places = [...folderNav(cwd)[direction]];
  let to: Place | null = null;
  while (!to && places.length) {
    const next = places.pop()!;
    if (await exists(next.path)) to = next;
  }
  if (!to) {
    write(cwd, { [direction]: [] });
    return null;
  }
  const other = direction === 'back' ? 'forward' : 'back';
  const { path, line, column, word } = from;
  write(cwd, { [direction]: places, [other]: [...folderNav(cwd)[other], { path, line, column, word }].slice(-NAV_PLACES_MAX) });
  setPending(cwd, to);
  return to;
}

/** One step back or forward, past files that are gone; a second press waits for the first and steps again. */
export function step(
  cwd: string,
  direction: 'back' | 'forward',
  here: Place,
  exists: (path: string) => Promise<boolean>,
): Promise<Place | null> {
  const next = (stepping.get(cwd) ?? Promise.resolve()).then(() => move(cwd, direction, here, exists));
  // a step that failed does not stop the one after it; its caller reports it
  const settled = () => undefined;
  stepping.set(cwd, next.then(settled, settled));
  return next;
}

export const setNavList = (cwd: string, list: NavResult | null) => write(cwd, { list });

/**
 * Whether a person types outside every file view. A search can take seconds: a jump that lands or a list that opens
 * then leaves the keyboard where it is, or the next letters would go into the file.
 */
export function typesElsewhere(): boolean {
  const at = document.activeElement;
  return !!at?.closest('input, textarea, [contenteditable="true"], iframe') && !at.closest('.file-view');
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useFolderNav = (cwd: string): FolderNav => useSyncExternalStore(subscribe, () => folderNav(cwd));

/** Tests: forget every folder. */
export function resetFileNav() {
  folders.clear();
  stepping.clear();
}
