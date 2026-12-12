// What a shared item carries into New chat: set when the person picks Start chat on it, shown by every composer that opens until the chat is started or the person leaves New chat.
import type { Picked } from '../remote/upload';
import { forget } from '../remote/attachmentMemory';
import { createDraftStore, type DraftHandle } from '../presentation/drafts';

/** `sent`: the chat started with it, so the item is done with. */
export type Handoff = { owner: string; itemId?: string; text: string; files: Picked[]; sent(): void };

let waiting: Handoff | null = null;
const acknowledged = new WeakSet<Handoff>();
const drafts = new WeakMap<Handoff, DraftHandle>();
type FileScope = { key: string; seeded: boolean };
const scopes = new WeakMap<Handoff, Map<string | null | undefined, FileScope>>();
let selection = 0;
let nextScope = 0;

const release = (held: Handoff | null) => {
  if (!held) return;
  for (const { key } of scopes.get(held)?.values() ?? []) forget(key);
  scopes.delete(held);
};

export function handOff(next: Handoff) {
  if (waiting !== next) release(waiting);
  const draft = createDraftStore().of('share');
  draft.set(next.text);
  drafts.set(next, draft);
  waiting = next;
}

/** A pending file read may only open the composer if there is still no newer navigation or share selection. */
export const nextShareSelection = () => ++selection;
export const isShareSelection = (expected: number) => expected === selection;

/** The share's temporary draft never mixes with the account's ordinary New chat draft. */
export const shareDraft = (owner: string | undefined) => (waiting && waiting.owner === owner ? drafts.get(waiting) : undefined);

/** Retain the upload IDs across a remount on the same computer so the original chat start can be retried. */
export function shareFiles(held: Handoff, pair: string | null | undefined) {
  let byPair = scopes.get(held);
  if (!byPair) scopes.set(held, (byPair = new Map()));
  let scope = byPair.get(pair);
  if (!scope) byPair.set(pair, (scope = { key: `share:${++nextScope}`, seeded: false }));
  return scope;
}

/** The waiting hand-off of this account; another account's is dropped. */
export function heldHandoff(owner: string | undefined): Handoff | null {
  if (waiting && waiting.owner !== owner) clearHandoff();
  return waiting;
}

/** The person left New chat: the item stays in the queue, and the next New chat is an empty one. */
export function clearHandoff() {
  release(waiting);
  waiting = null;
  nextShareSelection();
}

/** The chat that took this item was started, even if its composer has been dismissed. */
export function handoffSent(held: Handoff | null) {
  if (!held || acknowledged.has(held)) return;
  acknowledged.add(held);
  release(held);
  if (waiting === held) waiting = null;
  held.sent();
}
