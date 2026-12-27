// Where the unsent new chat runs, kept over a restart: what the person picked in Run on stays over the default machine Settings names,
// and a message not sent yet stays where it was.
import type { AppState } from './state';
import { get } from './core';
import { cleared, type Draft } from './draftSave';
import { rememberedNewChatHost, type Prefs } from './types';

/** The draft's machine and folder, or This computer picked by hand (`local`). `byDefault`: Settings put it there, not the person. */
export type SavedRunOn = { id: string; name: string; path: string; scope?: string; byDefault?: true } | { id: 'local' };

/** The folder on a remote machine picked for the next new chat, while nothing else was picked after it (a project or a local folder replaces it). */
export function newChatHostPick(s = get()): NonNullable<AppState['newChatHost']> | null {
  return s.newChatProjectId === null && s.newChatCwd === null ? s.newChatHost : null;
}

/** A message is written and not sent yet. */
export const unsent = (draft: Draft | undefined) => !!draft && !cleared(draft);

/** What the window saves for its new chat; null on this computer with nothing picked by hand. */
export function runOnToSave(s: AppState): SavedRunOn | null {
  const pick = newChatHostPick(s);
  if (!pick) return s.newChatOnThisMac ? { id: 'local' } : null;
  const { id, name, path, scope, remembered } = pick;
  return { id, name, path, scope, ...(remembered && { byDefault: true }) };
}

/** Whether what runOnToSave reads of the pick changed. */
export const runOnMoved = (s: AppState, prev: AppState) =>
  s.newChatHost !== prev.newChatHost || s.newChatOnThisMac !== prev.newChatOnThisMac;

/** A fresh window's machine pick: the saved one over the default machine; "Last used" already follows the last pick. */
export function restoredNewChatHost(prefs: Prefs, saved: SavedRunOn | null | undefined, draft: Draft | undefined): AppState['newChatHost'] {
  if (!prefs.newChatMachine || saved === undefined) return rememberedNewChatHost(prefs);
  const byHand = !!saved && !('byDefault' in saved);
  // an empty draft nobody placed is a new chat: it starts where Settings says now
  if (!byHand && !unsent(draft)) return rememberedNewChatHost(prefs);
  if (!saved || !('path' in saved)) return null;
  const { byDefault, ...pick } = saved;
  // one the default machine holds is not judged again: a machine that is away keeps it, with the offline strip
  const from = byDefault ? ({ remembered: true, settled: true } as const) : ({ restored: true } as const);
  return { ...pick, ...from, before: { projectId: 'none', cwd: null } };
}
